// 관리자 API — 서버 상태 조회 및 재시작
// 모든 엔드포인트는 UPDATE_TOKEN 으로 보호됨.
import type { FastifyInstance } from 'fastify';
import { readFileSync, existsSync, statSync, openSync, readSync, closeSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { exec } from 'node:child_process';
import { env } from '../env.js';
import { db } from '../db.js';
import { metrics } from '../metrics.js';
import { restartSelf } from './webhook.js';
import { listAllowedEmails, addAllowedEmail, removeAllowedEmail } from '../allowlist.js';
import { listTripFiles, readTripFile, saveTripFile, validateTripFile, isTripFileName, MAX_TRIP_FILE_BYTES } from '../trip-files.js';
import { listTripMembers, addTripMember, removeTripMember, isTripAdminEmail, tripSignedUpEmails } from '../trip-members.js';
import { runBench, storeSnapshot, latestSnapshot, history, withDeltas, frontendCompare } from '../bench/index.js';
import { computeScores, WINDOW_DAYS } from '../engagement.js';
import { recordSnapshotsNow } from '../weekly-snapshots.js';
import { getLevelRules, setLevelRules, DEFAULT_LEVEL_RULES } from '../level-rules.js';

// 큰 로그 파일에서 끝부분 maxBytes 만 읽어온다 (전체 로딩 방지).
function tailBytes(path: string, maxBytes: number): string {
  const st = statSync(path);
  const start = Math.max(0, st.size - maxBytes);
  const len = st.size - start;
  if (len <= 0) return '';
  const fd = openSync(path, 'r');
  try {
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, start);
    return buf.toString('utf8');
  } finally {
    closeSync(fd);
  }
}

// pino JSON 한 줄 → 화면용 객체. JSON 이 아니면(예: Node 크래시 스택) 원문 그대로.
function parseLine(line: string): { time: string | null; level: number | null; msg: string; raw: string } {
  try {
    const o = JSON.parse(line);
    if (typeof o === 'object' && o) {
      return {
        time: typeof o.time === 'number' ? new Date(o.time).toISOString() : null,
        level: typeof o.level === 'number' ? o.level : null,
        msg: o.msg ?? o.err?.message ?? '',
        raw: line,
      };
    }
  } catch { /* JSON 아님 */ }
  return { time: null, level: null, msg: line, raw: line };
}

function checkToken(req: any, reply: any): boolean {
  if (!env.UPDATE_TOKEN) { reply.code(403).send({ error: 'UPDATE_TOKEN not configured' }); return false; }
  const token = (req.query as any).token ?? (req.headers['x-admin-token'] as string);
  if (!token || token !== env.UPDATE_TOKEN) { reply.code(401).send({ error: 'invalid token' }); return false; }
  return true;
}

function uptimeHuman(ms: number): string {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [d && `${d}일`, h && `${h}시간`, m && `${m}분`, `${sec}초`].filter(Boolean).join(' ');
}

function readAppVersion(): string {
  const swPath = resolve(process.cwd(), '../sw.js');
  if (!existsSync(swPath)) return 'unknown';
  try {
    const content = readFileSync(swPath, 'utf8');
    const m = content.match(/CACHE_NAME\s*=\s*['"]([^'"]+)['"]/);
    return m ? m[1] : 'unknown';
  } catch { return 'unknown'; }
}

function getTaskStates(): Promise<Record<string, string>> {
  return new Promise((resolve) => {
    exec(
      'powershell -NoProfile -Command "Get-ScheduledTask MyPMBackend,MyPMTunnel | Select-Object TaskName,State | ConvertTo-Json"',
      (_err, stdout) => {
        try {
          const raw = JSON.parse(stdout.trim());
          const arr = Array.isArray(raw) ? raw : [raw];
          const result: Record<string, string> = {};
          for (const t of arr) result[t.TaskName] = t.State;
          resolve(result);
        } catch { resolve({}); }
      }
    );
  });
}

export default async function adminRoutes(app: FastifyInstance) {

  // GET /api/admin/status?token=...
  app.get('/api/admin/status', async (req, reply) => {
    if (!checkToken(req, reply)) return;

    const now = Date.now();
    const uptimeMs = now - metrics.startedAt;
    const mem = process.memoryUsage();
    const last1h = metrics.recentTs.length; // recentTs 는 항상 1시간 이내만 보관
    const last5m = metrics.recentTs.filter(t => t >= now - 300_000).length;

    const userCount = (db.prepare('SELECT COUNT(*) as n FROM users').get() as any).n as number;
    const deviceCount = (db.prepare('SELECT COUNT(*) as n FROM devices').get() as any).n as number;
    const alertCount = (db.prepare('SELECT COUNT(*) as n FROM alerts WHERE active=1').get() as any).n as number;
    const bundleCount = (db.prepare('SELECT COUNT(*) as n FROM data_bundle').get() as any).n as number;

    const tasks = await getTaskStates();

    return {
      ok: true,
      uptime_ms: uptimeMs,
      uptime_human: uptimeHuman(uptimeMs),
      started_at: new Date(metrics.startedAt).toISOString(),
      app_version: readAppVersion(),
      memory: {
        rss_mb: +(mem.rss / 1024 / 1024).toFixed(1),
        heap_used_mb: +(mem.heapUsed / 1024 / 1024).toFixed(1),
        heap_total_mb: +(mem.heapTotal / 1024 / 1024).toFixed(1),
      },
      requests: {
        total: metrics.total,
        last_5m: last5m,
        last_1h: last1h,
        last_at: metrics.lastAt ? new Date(metrics.lastAt).toISOString() : null,
        by_route: metrics.byRoute,
      },
      db: {
        users: userCount,
        devices: deviceCount,
        active_alerts: alertCount,
        data_bundles: bundleCount,
      },
      tasks,
      ts: new Date().toISOString(),
    };
  });

  // GET /api/admin/engagement?token=...&window=28
  //   사용자별 능동 참여도 점수(RFDBI) — 점수 내림차순.
  app.get('/api/admin/engagement', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const w = Math.max(1, Math.min(Number((req.query as any).window) || WINDOW_DAYS, 365));
    return { ok: true, window_days: w, users: computeScores(w), ts: new Date().toISOString() };
  });

  // GET /api/admin/derived?token=...
  //   사용자별 data_bundle 버전 vs 파생(derived) 버전·pricedAt·총액·XIRR 진단(서버 진실값).
  //   "편집 후 갱신했는데 XIRR 이 안 바뀐다" 류를 admin 화면에서 바로 확인하기 위함.
  app.get('/api/admin/derived', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const rows = db.prepare(`
      SELECT u.id AS user_id, u.email,
             b.version AS bundle_version, b.updated_at AS bundle_updated_at,
             d.data_version AS derived_version, d.priced_at AS priced_at,
             d.json AS derived_json, d.updated_at AS derived_updated_at
      FROM users u
      LEFT JOIN data_bundle b ON b.user_id = u.id
      LEFT JOIN derived d     ON d.user_id = u.id
      ORDER BY u.id
    `).all() as any[];
    const users = rows.map((r) => {
      let totals: any = null, kdXirr: number | null = null;
      try {
        const j = JSON.parse(r.derived_json || '{}');
        totals = j.totals || null;
        kdXirr = j.kd && j.kd.totals ? j.kd.totals.xirr : null;
      } catch { /* ignore */ }
      return {
        email: r.email,
        bundle_version: r.bundle_version ?? null,
        bundle_updated_at: r.bundle_updated_at ?? null,
        derived_version: r.derived_version ?? null,
        priced_at: r.priced_at ?? null,
        derived_updated_at: r.derived_updated_at ?? null,
        synced: r.bundle_version != null && r.derived_version != null
                && Number(r.bundle_version) === Number(r.derived_version),
        totals, // { totalValue, totalCash, totalPrincipal, xirr }
        kd_xirr: kdXirr,
      };
    });
    return { ok: true, users, ts: new Date().toISOString() };
  });

  // GET /api/admin/logs?token=...&lines=N&errorsOnly=1
  //   server.log 의 끝부분을 읽어 최근 N줄(또는 오류/경고만) 반환.
  app.get('/api/admin/logs', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const q = req.query as { lines?: string; errorsOnly?: string };
    const n = Math.min(Math.max(parseInt(q.lines ?? '120', 10) || 120, 1), 1000);
    const errorsOnly = q.errorsOnly === '1' || q.errorsOnly === 'true';

    const logPath = resolve(process.cwd(), env.LOG_PATH);
    if (!existsSync(logPath)) {
      return { ok: true, count: 0, lines: [], note: 'server.log 가 아직 없습니다 (Task Scheduler 로그 리다이렉트 확인).' };
    }

    try {
      // 오류만 볼 때는 요청 로그 노이즈 사이에서 찾아야 하므로 더 많이 읽는다.
      const text = tailBytes(logPath, errorsOnly ? 2 * 1024 * 1024 : 256 * 1024);
      let lines = text.split(/\r?\n/).filter(Boolean).map(parseLine);
      if (errorsOnly) {
        // level>=40(warn/error/fatal) 또는 JSON 이 아닌 줄(크래시 스택 등)만
        lines = lines.filter((l) => (l.level != null && l.level >= 40) || l.level == null);
      }
      lines = lines.slice(-n);
      return { ok: true, count: lines.length, errorsOnly, lines };
    } catch (e: any) {
      return reply.code(500).send({ error: e.message });
    }
  });

  // GET /api/admin/bench?token=...[&run=1][&base=<gitref>][&n=20]
  //   성과측정 결과 조회. run=1 이면 즉석 측정·저장. base 지정 시 해당 ref 대비 프론트 크기 비교.
  app.get('/api/admin/bench', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const q = req.query as { run?: string; base?: string; n?: string };
    const n = Math.min(Math.max(parseInt(q.n ?? '20', 10) || 20, 1), 100);

    let latest = latestSnapshot();
    let ran = false;
    if (q.run === '1' || q.run === 'true') {
      latest = await runBench();
      storeSnapshot(latest);
      ran = true;
    }
    const hist = history(n);
    const prev = hist.find((h) => latest && h.sha !== latest.sha) ?? hist[1] ?? null;
    return {
      ok: true,
      ran,
      latest: latest ? withDeltas(latest, prev) : null,
      baseCompare: q.base ? frontendCompare(q.base) : undefined,
      history: hist,
    };
  });

  // POST /api/admin/restart?token=...  — 독립 프로세스(restartSelf)로 태스크 재시작.
  // (webhook 자동배포와 동일 방식: exit 1 + Task Scheduler 실패-재시작 정책에 의존하지 않아 신뢰성↑)
  app.post('/api/admin/restart', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    reply.send({ ok: true, message: '재시작 중... 약 10초 후 복구됩니다.' });
    app.log.warn('[admin] 관리자 요청으로 재시작 (독립 프로세스)');
    restartSelf(s => app.log.info(s), s => app.log.error(s));
  });

  // POST /api/admin/snapshot-now?token=...  — 자동 계좌기록을 지금 시세로 즉시 기록 (오늘 날짜, 같은 날이면 갱신)
  app.post('/api/admin/snapshot-now', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const r = await recordSnapshotsNow();
    const n = r.results.reduce((s, x) => s + x.apps.length, 0);
    return { ok: true, day: r.day, recorded: n, results: r.results };
  });

  // GET /api/admin/snapshots?token=...&n=12  — 최근 자동 계좌기록 현황 (DB 기준, 최신순)
  app.get('/api/admin/snapshots', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const n = Math.min(Math.max(parseInt((req.query as any).n ?? '12', 10) || 12, 1), 100);
    const rows = db.prepare(
      `SELECT user_id AS userId, app, day, total, updated_at AS updatedAt
         FROM account_snapshots ORDER BY day DESC, updated_at DESC LIMIT ?`,
    ).all(n);
    return { ok: true, rows };
  });

  // POST /api/admin/restart-task?token=...  — Task Scheduler 태스크 재시작 (cloudflared 포함)
  app.post('/api/admin/restart-task', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const { task } = req.query as { task?: string };
    const allowed = ['MyPMBackend', 'MyPMTunnel'];
    if (!task || !allowed.includes(task)) {
      return reply.code(400).send({ error: `task must be one of: ${allowed.join(', ')}` });
    }
    reply.send({ ok: true, message: `${task} 재시작 중...` });
    exec(
      `powershell -NoProfile -Command "Stop-ScheduledTask ${task}; Start-ScheduledTask ${task}"`,
      (err) => { if (err) app.log.error(`[admin] ${task} 재시작 실패: ${err.message}`); }
    );
  });

  // ── 사용 수준 승급 추천 기준 ──
  // GET /api/level-rules  — 앱이 읽는 공개 설정 (민감정보 없음, 로그인 불필요)
  app.get('/api/level-rules', async () => ({ rules: getLevelRules() }));
  // GET/PUT /api/admin/level-rules?token=...  body: { rules: { '2': {...}, '3': {...} } }
  app.get('/api/admin/level-rules', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    return { rules: getLevelRules(), defaults: DEFAULT_LEVEL_RULES };
  });
  app.put('/api/admin/level-rules', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const rules = setLevelRules((req.body as any)?.rules);
    app.log.info(`[admin] 승급 추천 기준 변경: ${JSON.stringify(rules)}`);
    return { ok: true, rules };
  });

  // ── 로그인 허용목록(테스터 관리) ──
  // GET /api/admin/allowlist?token=...  — 허용 이메일 목록(가입 여부 포함)
  app.get('/api/admin/allowlist', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    return { emails: listAllowedEmails(), owner: env.OWNER_EMAIL || null };
  });

  // POST /api/admin/allowlist?token=...  body: { email, note? }  — 이메일 추가
  app.post('/api/admin/allowlist', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const { email, note } = (req.body ?? {}) as { email?: string; note?: string };
    if (!email || !email.trim()) return reply.code(400).send({ error: 'missing email' });
    try {
      const added = addAllowedEmail(email, note);
      app.log.info(`[admin] 허용목록 추가: ${email.trim().toLowerCase()} (신규=${added})`);
      return { ok: true, added };
    } catch (e: any) {
      return reply.code(400).send({ error: e?.message === 'invalid email' ? '이메일 형식이 올바르지 않습니다' : '추가 실패' });
    }
  });

  // DELETE /api/admin/allowlist?token=...&email=...  — 이메일 제거(소유자 제외)
  app.delete('/api/admin/allowlist', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const email = (req.query as any).email as string | undefined;
    if (!email || !email.trim()) return reply.code(400).send({ error: 'missing email' });
    try {
      const removed = removeAllowedEmail(email);
      app.log.info(`[admin] 허용목록 삭제: ${email.trim().toLowerCase()} (삭제됨=${removed})`);
      return { ok: true, removed };
    } catch (e: any) {
      return reply.code(400).send({ error: e?.message === 'cannot remove owner' ? '소유자 이메일은 삭제할 수 없습니다' : '삭제 실패' });
    }
  });

  // ── 계정 관리 (MyPM 허용목록 + 여행앱 멤버를 한 화면에서) ──
  // GET /api/admin/accounts  — 두 목록의 합집합, 이메일별 접근 권한 표시
  app.get('/api/admin/accounts', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const owner = env.OWNER_EMAIL || null;
    const tripSigned = tripSignedUpEmails();
    const map = new Map<string, any>();
    const row = (email: string) => {
      if (!map.has(email)) {
        map.set(email, {
          email, note: null, added_at: null,
          mypm: false, mypmSignedUp: false, trip: false, tripSignedUp: tripSigned.has(email),
          isOwner: !!owner && email === owner, isTripAdmin: isTripAdminEmail(email),
        });
      }
      return map.get(email);
    };
    for (const a of listAllowedEmails()) {
      const r = row(a.email);
      Object.assign(r, { mypm: true, mypmSignedUp: a.signed_up, note: a.note, added_at: a.added_at });
    }
    for (const t of listTripMembers()) {
      const r = row(t.email);
      r.trip = true;
      r.note ??= t.note;
      if (!r.added_at || t.added_at < r.added_at) r.added_at = t.added_at;
    }
    for (const e of env.TRIP_ADMIN_EMAILS) row(e).trip = true; // 여행 관리자는 항상 여행앱 멤버
    if (owner) Object.assign(row(owner), { mypm: true, trip: true }); // 소유자는 기본으로 MyPM·여행 모두 허용
    const accounts = [...map.values()].sort((a, b) => String(a.added_at ?? '').localeCompare(String(b.added_at ?? '')));
    return { accounts };
  });

  // PUT /api/admin/accounts  body: { email, note?, mypm?: bool, trip?: bool }  — 지정한 앱 권한만 켜고/끈다
  app.put('/api/admin/accounts', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const { email, note, mypm, trip } = (req.body ?? {}) as { email?: string; note?: string; mypm?: unknown; trip?: unknown };
    if (!email || !email.trim()) return reply.code(400).send({ error: 'missing email' });
    if (mypm !== undefined && typeof mypm !== 'boolean') return reply.code(400).send({ error: 'mypm must be boolean' });
    if (trip !== undefined && typeof trip !== 'boolean') return reply.code(400).send({ error: 'trip must be boolean' });
    const e = email.trim().toLowerCase();
    try {
      if (mypm === true) addAllowedEmail(e, note);
      if (mypm === false) removeAllowedEmail(e);
      if (trip === true) addTripMember(e, note);
      if (trip === false) removeTripMember(e);
    } catch (err: any) {
      const m = err?.message;
      const msg = m === 'invalid email' ? '이메일 형식이 올바르지 않습니다'
        : m === 'cannot remove owner' ? '소유자는 MyPM 접근을 끌 수 없습니다'
        : m === 'cannot remove trip admin' ? '소유자·여행앱 관리자는 여행 접근을 끌 수 없습니다'
        : '변경 실패';
      return reply.code(400).send({ error: msg });
    }
    app.log.info(`[admin] 계정 권한 변경: ${e} mypm=${mypm ?? '-'} trip=${trip ?? '-'}`);
    return { ok: true };
  });

  // ── 여행앱 화면 파일 (index.html / trip-data.js) — git 을 거치지 않고 서버 폴더에 직접 ──
  // GET /api/admin/trip-files            — 상태 목록
  app.get('/api/admin/trip-files', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    reply.header('Cache-Control', 'no-store');
    return listTripFiles();
  });

  // GET /api/admin/trip-files/:name      — 내용 다운로드(수정용)
  app.get('/api/admin/trip-files/:name', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    const name = (req.params as any).name;
    if (!isTripFileName(name)) return reply.code(400).send({ error: 'unknown file' });
    const content = await readTripFile(name);
    if (content === null) return reply.code(404).send({ error: '파일 없음' });
    reply.header('Cache-Control', 'no-store');
    reply.header('Content-Disposition', `attachment; filename="${name}"`);
    return reply.type(name.endsWith('.html') ? 'text/html; charset=utf-8' : 'text/javascript; charset=utf-8').send(content);
  });

  // PUT /api/admin/trip-files/:name  body: { content: string }  — 업로드(기존 파일은 .backup 에 보관)
  app.put('/api/admin/trip-files/:name', { bodyLimit: MAX_TRIP_FILE_BYTES * 2 }, async (req, reply) => {
    if (!checkToken(req, reply)) return;
    reply.header('Cache-Control', 'no-store');
    const name = (req.params as any).name;
    if (!isTripFileName(name)) return reply.code(400).send({ error: 'index.html 또는 trip-data.js 만 올릴 수 있습니다' });
    const content = (req.body as any)?.content;
    if (typeof content !== 'string') return reply.code(400).send({ error: 'missing content' });
    const v = validateTripFile(name, content);
    if (v.error) return reply.code(400).send({ error: v.error });
    try {
      const { backedUp } = await saveTripFile(name, content);
      app.log.info(`[admin] 여행앱 파일 업로드: ${name} (${Buffer.byteLength(content, 'utf8')}B, 백업=${backedUp})`);
      return { ok: true, backedUp, info: v.info };
    } catch (e: any) {
      app.log.error(`[admin] 여행앱 파일 저장 실패: ${name} ${e?.message}`);
      return reply.code(500).send({ error: '저장 실패 — 서버 로그 확인' });
    }
  });

  // ── 여행앱 채팅 비우기 (가족에게 배포하기 전 테스트 메시지 정리 등) ──
  // GET  /api/admin/trip-chat            → { count, last }  메시지 수·마지막 메시지 시각
  // POST /api/admin/trip-chat/clear      body: { confirm: '채팅삭제' }  → 지우기 전에 DB 폴더에 JSON 백업 후 전부 삭제
  //  - 메시지 번호(AUTOINCREMENT)는 되돌리지 않는다: 열려 있는 앱이 '마지막으로 받은 번호' 이후만 가져오므로,
  //    번호가 1부터 다시 시작하면 새 메시지를 못 받는다.
  const chatCount = () => {
    try { return db.prepare('SELECT COUNT(*) AS c, MAX(ts) AS last FROM trip_messages WHERE deleted = 0').get() as { c: number; last: number | null }; }
    catch { return { c: 0, last: null }; }
  };
  app.get('/api/admin/trip-chat', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    reply.header('Cache-Control', 'no-store');
    const r = chatCount();
    return { count: r.c, last: r.last };
  });
  app.post('/api/admin/trip-chat/clear', async (req, reply) => {
    if (!checkToken(req, reply)) return;
    reply.header('Cache-Control', 'no-store');
    if ((req.body as any)?.confirm !== '채팅삭제') return reply.code(400).send({ error: "확인 문구 '채팅삭제' 가 필요합니다" });
    const rows = db.prepare('SELECT id, uid, nick, kind, text, place, ts FROM trip_messages ORDER BY id').all();
    if (!rows.length) return { ok: true, deleted: 0, backup: null };
    const dir = dirname(resolve(env.DB_PATH));
    mkdirSync(dir, { recursive: true });
    const name = `trip-chat-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
    try {
      writeFileSync(resolve(dir, name), JSON.stringify({ exportedAt: new Date().toISOString(), messages: rows }, null, 1), 'utf8');
    } catch (e: any) {
      app.log.error(`[admin] 채팅 백업 실패 — 삭제 중단: ${e?.message}`);
      return reply.code(500).send({ error: '백업 파일을 만들지 못해 삭제하지 않았습니다' });
    }
    const deleted = db.prepare('DELETE FROM trip_messages').run().changes;
    app.log.info(`[admin] 여행앱 채팅 비움: ${deleted}건 (백업 ${name})`);
    return { ok: true, deleted, backup: name };
  });
}
