// 가족여행 앱 웹 푸시 알림 — 「여기로 집합」 등을 휴대폰 잠금화면 알림으로.
// 외부 패키지 없이 Node 내장 crypto 로 표준(RFC 8291 메시지 암호화 aes128gcm + RFC 8292 VAPID 서명)을 구현한다.
// (자동 배포는 npm install 을 하지 않으므로 새 의존성을 추가하지 않음)
//   GET  /trip/api/push/key           → { key } VAPID 공개키(브라우저 구독용, 비밀 아님)
//   POST /trip/api/push/subscribe     → { subscription } 이 기기 구독 저장(같은 endpoint 면 갱신)
//   POST /trip/api/push/unsubscribe   → { endpoint }
//   POST /trip/api/push/test          → 내 기기들로 테스트 알림
// VAPID 개인키는 처음 쓸 때 생성해 DB(app_meta)에 저장 — 코드·저장소에 두지 않는다(토큰 서명키와 같은 방식).
// 아이폰은 「홈 화면에 추가」한 앱(iOS 16.4+)에서만 알림을 받을 수 있다.
import { createCipheriv, createECDH, createHmac, createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { db } from './db.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS trip_push_subs (
    endpoint   TEXT PRIMARY KEY,
    uid        TEXT NOT NULL,
    p256dh     TEXT NOT NULL,
    auth       TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    last_ok    INTEGER
  );
`);

const b64u = (b: Buffer) => b.toString('base64url');
const fromB64u = (s: string) => Buffer.from(s, 'base64url');
// 알림 서버에 보내는 VAPID 'sub'(연락처) — 사용자 이메일 대신 사이트 주소를 쓴다.
const VAPID_SUB = process.env.TRIP_PUSH_SUBJECT || 'https://mypm.growpension.com/trip/';

// ── VAPID 키 (DB 보관) ──
let vapid: { priv: ReturnType<typeof createPrivateKey>; pubRaw: Buffer } | null = null;
function getVapid() {
  if (vapid) return vapid;
  const row = db.prepare("SELECT value FROM app_meta WHERE key = 'trip_vapid_private'").get() as { value: string } | undefined;
  let pem = row?.value;
  if (!pem) {
    pem = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }) as string;
    db.prepare("INSERT OR IGNORE INTO app_meta (key, value) VALUES ('trip_vapid_private', ?)").run(pem);
    pem = (db.prepare("SELECT value FROM app_meta WHERE key = 'trip_vapid_private'").get() as { value: string }).value;
  }
  const priv = createPrivateKey(pem);
  const jwk = createPublicKey(priv).export({ format: 'jwk' }) as { x: string; y: string };
  vapid = { priv, pubRaw: Buffer.concat([Buffer.from([4]), fromB64u(jwk.x), fromB64u(jwk.y)]) };
  return vapid;
}
export const vapidPublicKey = () => b64u(getVapid().pubRaw);

// RFC 8292 — Authorization: vapid t=<ES256 JWT>, k=<공개키>
export function vapidAuth(endpoint: string): string {
  const v = getVapid();
  const aud = new URL(endpoint).origin;
  const enc = (o: object) => b64u(Buffer.from(JSON.stringify(o)));
  const data = enc({ typ: 'JWT', alg: 'ES256' }) + '.' + enc({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: VAPID_SUB });
  const sig = sign('sha256', Buffer.from(data), { key: v.priv, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${data}.${b64u(sig)}, k=${b64u(v.pubRaw)}`;
}

// RFC 8291 — aes128gcm 단일 레코드 암호화
const hmac = (key: Buffer, data: Buffer) => createHmac('sha256', key).update(data).digest();
export function encryptPayload(p256dh: string, authSecret: string, plaintext: Buffer): Buffer {
  const uaPub = fromB64u(p256dh), auth = fromB64u(authSecret);
  if (uaPub.length !== 65 || auth.length < 16) throw new Error('bad subscription keys');
  const ecdh = createECDH('prime256v1'); ecdh.generateKeys();
  const asPub = ecdh.getPublicKey();                       // 65바이트(비압축)
  const secret = ecdh.computeSecret(uaPub);
  const prkKey = hmac(auth, secret);
  const ikm = hmac(prkKey, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, asPub, Buffer.from([1])]));
  const salt = randomBytes(16);
  const prk = hmac(salt, ikm);
  const cek = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: aes128gcm\0'), Buffer.from([1])])).subarray(0, 16);
  const nonce = hmac(prk, Buffer.concat([Buffer.from('Content-Encoding: nonce\0'), Buffer.from([1])])).subarray(0, 12);
  const c = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([c.update(Buffer.concat([plaintext, Buffer.from([2])])), c.final(), c.getAuthTag()]);
  const rs = Buffer.alloc(4); rs.writeUInt32BE(4096);
  return Buffer.concat([salt, rs, Buffer.from([asPub.length]), asPub, body]);
}

type Sub = { endpoint: string; uid: string; p256dh: string; auth: string };
export type PushMsg = { title: string; body: string; url?: string; tag?: string };

async function sendOne(s: Sub, msg: PushMsg): Promise<number> {
  const res = await fetch(s.endpoint, {
    method: 'POST',
    headers: { Authorization: vapidAuth(s.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'high' },
    body: new Uint8Array(encryptPayload(s.p256dh, s.auth, Buffer.from(JSON.stringify(msg)))),
    signal: AbortSignal.timeout(10_000),
  });
  return res.status;
}

// 여러 기기로 보냄. 만료된 구독(404·410)은 지운다. 결과를 로그에 남김.
export async function pushTo(filter: { exceptUid?: string; onlyUid?: string }, msg: PushMsg, log?: (s: string) => void) {
  const all = db.prepare('SELECT endpoint, uid, p256dh, auth FROM trip_push_subs').all() as Sub[];
  const subs = all.filter((s) => (!filter.exceptUid || s.uid !== filter.exceptUid) && (!filter.onlyUid || s.uid === filter.onlyUid));
  let ok = 0, gone = 0, fail = 0;
  const okUids = new Set<string>();
  await Promise.all(subs.map(async (s) => {
    try {
      const st = await sendOne(s, msg);
      if (st >= 200 && st < 300) { ok++; okUids.add(s.uid); db.prepare('UPDATE trip_push_subs SET last_ok = ? WHERE endpoint = ?').run(Date.now(), s.endpoint); }
      else if (st === 404 || st === 410) { gone++; db.prepare('DELETE FROM trip_push_subs WHERE endpoint = ?').run(s.endpoint); }
      else fail++;
    } catch { fail++; }
  }));
  log?.(`[trip-push] ${msg.tag ?? ''} 대상 ${subs.length} · 성공 ${ok} · 만료삭제 ${gone} · 실패 ${fail}`);
  return { total: subs.length, people: new Set(subs.map((s) => s.uid)).size, ok, okPeople: okUids.size, gone, fail };
}

const ENDPOINT_RE = /^https:\/\/[A-Za-z0-9.-]+(:\d+)?\/\S{1,1500}$/;
const B64U_RE = /^[A-Za-z0-9_-]+={0,2}$/;

export function registerPushRoutes(
  app: FastifyInstance,
  api: string,
  h: { requireTripAuth: preHandlerHookHandler; requireSameOrigin: preHandlerHookHandler; user: (req: FastifyRequest) => { id: number } },
  opts: { allowHttpEndpoint?: boolean } = {}
) {
  const write = [h.requireSameOrigin, h.requireTripAuth];
  app.get(`${api}/push/key`, { preHandler: h.requireTripAuth }, async () => ({ key: vapidPublicKey() }));

  app.post(`${api}/push/subscribe`, { preHandler: write, bodyLimit: 4 * 1024 }, async (req, reply) => {
    const s = (req.body as any)?.subscription;
    const endpoint = s?.endpoint, p256dh = s?.keys?.p256dh, auth = s?.keys?.auth;
    const epOk = typeof endpoint === 'string' && (ENDPOINT_RE.test(endpoint) || (opts.allowHttpEndpoint && /^http:\/\/127\.0\.0\.1:\d+\/\S+$/.test(endpoint)));
    if (!epOk || typeof p256dh !== 'string' || !B64U_RE.test(p256dh) || fromB64u(p256dh).length !== 65 || typeof auth !== 'string' || !B64U_RE.test(auth) || fromB64u(auth).length < 16)
      return reply.code(400).send({ error: 'bad subscription' });
    db.prepare(`INSERT INTO trip_push_subs (endpoint, uid, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(endpoint) DO UPDATE SET uid = excluded.uid, p256dh = excluded.p256dh, auth = excluded.auth`)
      .run(endpoint, String(h.user(req).id), p256dh, auth, Date.now());
    return { ok: true };
  });

  app.post(`${api}/push/unsubscribe`, { preHandler: write, bodyLimit: 4 * 1024 }, async (req) => {
    const endpoint = (req.body as any)?.endpoint;
    if (typeof endpoint === 'string') db.prepare('DELETE FROM trip_push_subs WHERE endpoint = ? AND uid = ?').run(endpoint, String(h.user(req).id));
    return { ok: true };
  });

  app.post(`${api}/push/test`, { preHandler: write }, async (req) => {
    const r = await pushTo({ onlyUid: String(h.user(req).id) }, { title: '🔔 알림 테스트', body: '시드니 여행 앱 알림이 잘 와요!', url: '/trip/', tag: 'test' }, (s) => app.log.info(s));
    return r;
  });
}
