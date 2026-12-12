// 인증 — 구글 로그인(OIDC) + 앱 자체 세션 토큰.
//
// 흐름: 프론트(Google Identity Services)가 받은 구글 ID 토큰(credential)을
//      POST /api/auth/google 로 보내면, 서버가 검증 + 허용목록(ALLOWED_EMAILS) 확인 후
//      사용자별 앱 토큰을 발급한다. 이후 보호 라우트는 Authorization: Bearer <앱토큰> 으로 접근.
//
// 앱 토큰: base64url(payload).base64url(HMAC-SHA256)  payload = { uid, exp }
//          (서명키는 DB app_meta.token_secret 에 영속 → 재시작에도 토큰 유지)
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { OAuth2Client } from 'google-auth-library';
import { env } from './env.js';
import { db, getTokenSecret } from './db.js';
import { upsertGoogleUser } from './users.js';
import { isEmailAllowed, removeAllowedEmail } from './allowlist.js';
import { bumpActivity } from './engagement.js';
import { tripLoginRedirect } from './trip.js';

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30일

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString('base64url');
}

export function signToken(uid: number): string {
  const payload = b64url(JSON.stringify({ uid, exp: Date.now() + TOKEN_TTL_MS }));
  const sig = b64url(createHmac('sha256', getTokenSecret()).update(payload).digest());
  return `${payload}.${sig}`;
}

export function verifyToken(token: string): number | null {
  const dot = token.indexOf('.');
  if (dot < 0) return null;
  const payload = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  const expected = b64url(createHmac('sha256', getTokenSecret()).update(payload).digest());
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const obj = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!obj || typeof obj.uid !== 'number' || typeof obj.exp !== 'number') return null;
    if (Date.now() > obj.exp) return null;
    return obj.uid;
  } catch {
    return null;
  }
}

// 보호 라우트용 preHandler — 검증 성공 시 req.userId 설정.
export async function requireAuth(req: FastifyRequest, reply: FastifyReply) {
  const header = req.headers.authorization ?? '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : '';
  const uid = token ? verifyToken(token) : null;
  if (!uid) return reply.code(401).send({ error: 'unauthorized' });
  // 삭제된 계정의 토큰 방지
  const exists = db.prepare('SELECT 1 FROM users WHERE id = ?').get(uid);
  if (!exists) return reply.code(401).send({ error: 'unauthorized' });
  (req as any).userId = uid;
  // 패시브 참여도: 인증요청 1건으로 last_active 갱신(활동일 집계는 실제 상호작용 시에만).
  try { bumpActivity(uid, { req: true }); } catch { /* 집계 실패는 무시 */ }
}

// 사용자 한 명의 모든 데이터를 삭제(트랜잭션). FK CASCADE 가 없는 오래된 DB 도 있어 테이블별로 명시 삭제.
const USER_TABLES = ['data_bundle', 'data_backups', 'account_snapshots', 'derived', 'alerts', 'devices', 'user_activity', 'activity_daily'];
export function deleteUserEverywhere(uid: number): void {
  db.transaction(() => {
    for (const t of USER_TABLES) {
      const has = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name = ?").get(t);
      if (has) db.prepare(`DELETE FROM ${t} WHERE user_id = ?`).run(uid);
    }
    db.prepare('DELETE FROM users WHERE id = ?').run(uid);
  })();
}

// 라우트 내에서 인증된 사용자 ID 를 꺼내는 헬퍼.
export function userId(req: FastifyRequest): number {
  return (req as any).userId as number;
}

// 인터넷 노출(Cloudflare Tunnel) 대비 — 로그인 무차별 대입 완화.
const FAIL_LIMIT = 10; // 창 내 허용 실패 횟수
const FAIL_WINDOW_MS = 5 * 60_000; // 5분
const loginFails = new Map<string, { count: number; first: number }>();

// 터널 뒤에서는 req.ip 가 로컬(127.0.0.1)이므로 Cloudflare 가 전달하는 실제 IP 를 우선 사용.
function clientKey(req: FastifyRequest): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.length) return cf;
  return req.ip;
}

let googleClient: OAuth2Client | null = null;
function getGoogleClient(): OAuth2Client {
  if (!googleClient) googleClient = new OAuth2Client(env.GOOGLE_CLIENT_ID);
  return googleClient;
}

export default async function authRoutes(app: FastifyInstance) {
  // 구글 로그인 — credential(구글 ID 토큰) 검증 → 허용목록 확인 → 앱 토큰 발급.
  app.post('/api/auth/google', async (req, reply) => {
    if (!env.GOOGLE_CLIENT_ID) {
      return reply.code(503).send({ error: 'GOOGLE_CLIENT_ID not configured' });
    }

    const key = clientKey(req);
    const now = Date.now();
    const rec = loginFails.get(key);
    const inWindow = !!rec && now - rec.first < FAIL_WINDOW_MS;
    if (inWindow && rec!.count >= FAIL_LIMIT) {
      return reply.code(429).send({ error: 'too many attempts, try again later' });
    }
    const bump = () => {
      if (inWindow) rec!.count++;
      else loginFails.set(key, { count: 1, first: now });
    };

    const credential = (req.body as any)?.credential as string | undefined;
    if (!credential) return reply.code(400).send({ error: 'missing credential' });

    let payload;
    try {
      const ticket = await getGoogleClient().verifyIdToken({
        idToken: credential,
        audience: env.GOOGLE_CLIENT_ID,
      });
      payload = ticket.getPayload();
    } catch {
      bump();
      return reply.code(401).send({ error: 'invalid google credential' });
    }

    if (!payload || !payload.email || !payload.email_verified || !payload.sub) {
      bump();
      return reply.code(401).send({ error: 'email not verified' });
    }

    const email = payload.email.toLowerCase();
    if (!isEmailAllowed(email)) {
      bump();
      return reply.code(403).send({ error: 'email not allowed' });
    }

    loginFails.delete(key); // 성공 시 리셋
    const user = upsertGoogleUser({ sub: payload.sub, email, name: payload.name ?? null });
    return { token: signToken(user.id), user: { email: user.email, name: user.name } };
  });

  // 현재 로그인 사용자 정보 (토큰 유효성 확인용).
  app.get('/api/auth/me', { preHandler: requireAuth }, async (req) => {
    const row = db.prepare('SELECT email, name FROM users WHERE id = ?').get(userId(req));
    return row ?? {};
  });

  // 토큰 자동 갱신(슬라이딩 세션) — 현재 유효한 토큰을 새 30일 토큰으로 재발급.
  // requireAuth 가 서명·만료·사용자 존재를 검증하므로, 만료된 토큰은 401 로 거부되어
  // 스스로 갱신할 수 없다(의도된 동작: 만료 후에는 재로그인 필요).
  // 프론트는 페이지 로드 시 만료까지 10일 미만 남았을 때만 호출한다.
  app.post('/api/auth/refresh', { preHandler: requireAuth }, async (req) => {
    return { token: signToken(userId(req)) };
  });

  // 계정 삭제(회원 탈퇴) — 본인 계정과 모든 데이터를 즉시 영구 삭제.
  //  - 실수 방지: body { confirm: 'DELETE' } 필수
  //  - 소유자(OWNER_EMAIL) 계정은 서버 관리 계정이라 앱에서 삭제 불가(403)
  //  - 허용목록의 이메일도 지움 → 다시 쓰려면 관리자가 다시 추가해야 함
  //  - 삭제 후 기존 토큰은 requireAuth 의 사용자 존재 확인으로 자동 무효화
  app.post('/api/auth/delete-account', { preHandler: requireAuth }, async (req, reply) => {
    if ((req.body as any)?.confirm !== 'DELETE') return reply.code(400).send({ error: 'confirm required' });
    const uid = userId(req);
    const row = db.prepare('SELECT email FROM users WHERE id = ?').get(uid) as { email: string } | undefined;
    if (!row) return reply.code(404).send({ error: 'not found' });
    const email = row.email.toLowerCase();
    if (env.OWNER_EMAIL && email === env.OWNER_EMAIL.toLowerCase()) {
      return reply.code(403).send({ error: 'owner account cannot be deleted' });
    }
    deleteUserEverywhere(uid);
    try { removeAllowedEmail(email); } catch { /* 소유자 보호 등 — 무시 */ }
    req.log.info({ uid }, '[account] deleted');
    return { ok: true };
  });

  // GIS redirect 모드 — Google이 인증 후 form POST로 credential 전달
  app.addContentTypeParser(
    'application/x-www-form-urlencoded',
    { parseAs: 'string' },
    (_req, body, done) => {
      const params = new URLSearchParams(body as string);
      const obj: Record<string, string> = {};
      params.forEach((v, k) => { obj[k] = v; });
      done(null, obj);
    }
  );

  // 📱 모바일 앱(mobile/, Expo) 로그인 — 앱이 시스템 인증 브라우저로 이 페이지를 열면
  //   구글 리다이렉트 로그인 → /api/auth/google-redirect 가 mypm_app_login 표시를 보고
  //   mypm://auth?app_token=...&state=... 로 앱에 토큰을 돌려준다. (state: 앱이 만든 임의값, 응답 위조 방지용)
  app.get('/api/auth/app-login', async (req, reply) => {
    const state = String((req.query as Record<string, string>)?.state ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
    if (!state) return reply.code(400).send({ error: 'missing state' });
    // 개발용(Expo Go) 콜백 — exp://<개발서버>/--/auth 형태만 허용하고, 실제 토큰은 소유자 계정에게만 돌려준다(appLoginRedirect).
    const cb = String((req.query as Record<string, string>)?.cb ?? '');
    const cookies = [`mypm_app_login=${state}; Path=/api/auth; Max-Age=600; SameSite=None; Secure; HttpOnly`];
    if (cb && cb !== APP_SCHEME) {
      if (!DEV_CALLBACK_RE.test(cb)) return reply.code(400).send({ error: 'invalid callback', received: cb.slice(0, 300) });
      cookies.push(`mypm_app_dev=${Buffer.from(cb).toString('base64url')}; Path=/api/auth; Max-Age=600; SameSite=None; Secure; HttpOnly`);
    } else {
      cookies.push('mypm_app_dev=; Path=/api/auth; Max-Age=0; SameSite=None; Secure; HttpOnly');
    }
    reply.header('Set-Cookie', cookies);
    reply.header('Cache-Control', 'no-store');
    reply.type('text/html; charset=utf-8');
    return appLoginPage();
  });

  app.post('/api/auth/google-redirect', async (req, reply) => {
    // 가족여행 앱(홈 화면 앱)에서 시작한 로그인 — 여행앱 로그인 화면이 남긴 trip_login 표시로 구분한다.
    const ck = (n: string) => (req.headers.cookie ?? '').split(';').map((x) => x.trim()).find((x) => x.startsWith(n + '='))?.slice(n.length + 1);
    const appState = ck('mypm_app_login');
    if (appState) return appLoginRedirect(req, reply, appState);
    const isTrip = ck('trip_login') === '1';
    const back = (msg: string) => reply.redirect((isTrip ? '/trip/' : '/') + '?login_error=' + encodeURIComponent(msg));
    const credential = (req.body as Record<string, string>)?.credential;
    if (!credential) return back('credential 없음');
    if (!env.GOOGLE_CLIENT_ID) return back('서버 설정 오류');
    let payload;
    try {
      const ticket = await getGoogleClient().verifyIdToken({
        idToken: credential, audience: env.GOOGLE_CLIENT_ID,
      });
      payload = ticket.getPayload();
    } catch {
      return back('Google 인증 실패');
    }
    if (!payload?.email || !payload.email_verified || !payload.sub) return back('이메일 미인증');
    if (isTrip) {
      // 구글 권장 CSRF 검사: g_csrf_token 쿠키 = 본문 값
      const bodyCsrf = (req.body as Record<string, string>)?.g_csrf_token;
      if (!bodyCsrf || bodyCsrf !== ck('g_csrf_token')) return back('로그인 확인 실패 — 다시 시도해 주세요');
      return tripLoginRedirect({ sub: payload.sub, email: payload.email, name: payload.name ?? null }, reply);
    }
    if (!isEmailAllowed(payload.email.toLowerCase()))
      return reply.redirect('/?login_error=' + encodeURIComponent('허용되지 않은 계정'));
    const user = upsertGoogleUser({ sub: payload.sub, email: payload.email.toLowerCase(), name: payload.name ?? null });
    const token = signToken(user.id);
    const base = `/?app_token=${encodeURIComponent(token)}`;
    return payload.picture
      ? reply.redirect(base + '&gp=' + encodeURIComponent(payload.picture))
      : reply.redirect(base);
  });
}

// ── 📱 모바일 앱 로그인 ──
const APP_SCHEME = 'mypm://auth';
// Expo Go 개발 서버 주소(예: exp://abc-anonymous-8081.exp.direct/--/auth, exp://192.168.0.5:8081/--/auth)
//   exp:// · exps:// 모두, 호스트 뒤 경로가 붙는 형태(…/--/auth)까지 허용. 토큰은 어차피 소유자에게만 돌려준다.
const DEV_CALLBACK_RE = /^exps?:\/\/[A-Za-z0-9._-]{1,200}(:\d{1,5})?(\/[A-Za-z0-9._~%+-]{1,100}){0,4}\/--\/auth$/;
async function appLoginRedirect(req: FastifyRequest, reply: FastifyReply, state: string) {
  const clear = [
    'mypm_app_login=; Path=/api/auth; Max-Age=0; SameSite=None; Secure; HttpOnly',
    'mypm_app_dev=; Path=/api/auth; Max-Age=0; SameSite=None; Secure; HttpOnly',
  ];
  const devRaw = (req.headers.cookie ?? '').split(';').map((x) => x.trim()).find((x) => x.startsWith('mypm_app_dev='))?.slice(13);
  let devCb: string | null = null;
  if (devRaw) {
    try { const u = Buffer.from(devRaw, 'base64url').toString('utf8'); if (DEV_CALLBACK_RE.test(u)) devCb = u; } catch { /* 무시 */ }
  }
  const target = devCb ?? APP_SCHEME;
  const back = (q: string) => reply.header('Set-Cookie', clear).redirect(`${target}?state=${encodeURIComponent(state)}&${q}`);
  const fail = (msg: string) => back('error=' + encodeURIComponent(msg));
  const body = (req.body as Record<string, string>) ?? {};
  if (!body.credential) return fail('credential 없음');
  // 구글 권장 CSRF 검사: g_csrf_token 쿠키 = 본문 값
  const ck = (req.headers.cookie ?? '').split(';').map((x) => x.trim()).find((x) => x.startsWith('g_csrf_token='))?.slice(13);
  if (!body.g_csrf_token || body.g_csrf_token !== ck) return fail('로그인 확인 실패 — 다시 시도해 주세요');
  if (!env.GOOGLE_CLIENT_ID) return fail('서버 설정 오류');
  let payload;
  try {
    const ticket = await getGoogleClient().verifyIdToken({ idToken: body.credential, audience: env.GOOGLE_CLIENT_ID });
    payload = ticket.getPayload();
  } catch {
    return fail('Google 인증 실패');
  }
  if (!payload?.email || !payload.email_verified || !payload.sub) return fail('이메일 미인증');
  if (!isEmailAllowed(payload.email.toLowerCase())) return fail('허용되지 않은 계정');
  // 개발용(Expo Go) 로그인은 소유자 계정만 — 다른 계정의 토큰이 개발 서버 주소로 넘어가지 않게 한다.
  if (devCb && !(env.OWNER_EMAIL && payload.email.toLowerCase() === env.OWNER_EMAIL.toLowerCase())) {
    return fail('개발용 앱(Expo Go) 로그인은 소유자 계정만 가능합니다');
  }
  const user = upsertGoogleUser({ sub: payload.sub, email: payload.email.toLowerCase(), name: payload.name ?? null });
  return back('app_token=' + encodeURIComponent(signToken(user.id)));
}

function appLoginPage(): string {
  const cid = JSON.stringify(env.GOOGLE_CLIENT_ID || '').replace(/</g, '\\u003c');
  return `<!doctype html>
<html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex"><title>MyPM 로그인</title>
<style>
html,body{margin:0;background:#f5f6f8;color:#0f172a;font-family:-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo",sans-serif}
main{max-width:360px;margin:16vh auto 0;padding:0 16px;text-align:center}
.card{background:#fff;border-radius:18px;padding:30px 20px;box-shadow:0 1px 3px rgba(0,0,0,.08)}
h1{font-size:21px;margin:0 0 6px}p{color:#64748b;font-size:14px;margin:0 0 22px}
#btn{display:flex;justify-content:center;min-height:44px}#msg{color:#dc2626;font-size:13px;margin-top:14px;min-height:18px}
</style></head><body><main><div class="card">
<h1>🌱 MyPM</h1><p>구글 계정으로 로그인하세요</p><div id="btn"></div><div id="msg"></div></div></main>
<script src="https://accounts.google.com/gsi/client" async defer onload="init()"></script>
<script>
var CID=${cid};
function init(){
  if(!CID){document.getElementById('msg').textContent='서버 설정 오류';return}
  google.accounts.id.initialize({client_id:CID,ux_mode:'redirect',login_uri:location.origin+'/api/auth/google-redirect'});
  google.accounts.id.renderButton(document.getElementById('btn'),{theme:'outline',size:'large',text:'signin_with',locale:'ko',width:260});
}
</script></body></html>`;
}
