// 가족여행 앱 「내 위치 알리기」 — 켠 가족끼리 서로의 현재 위치를 한 지도에서 본다.
//   GET    /trip/api/live          → { people: [...] }  지금 알리는 중인 사람만(멈춤·90초 소식 없음 제외)
//   POST   /trip/api/live          → { lat, lng, acc?, nick?, dev, takeover? }  위치 갱신
//   POST   /trip/api/live/pause    → { dev }  앱이 화면 뒤로 감 → 가족 지도에서 바로 감춤(알리는 기기 정보는 유지)
//   DELETE /trip/api/live?dev=..   → 스위치 끔(그 기기가 알리는 중일 때만 위치 삭제)
// 규칙(v0.022)
//  - 계정마다 「알리는 기기」는 하나: 스위치를 켠 기기가 takeover 로 넘겨받는다. 다른 기기의 갱신은 409(other-device)
//    → 그 기기는 스스로 스위치를 끄고 안내한다(같은 계정 두 기기의 위치가 번갈아 덮이는 문제 방지).
//  - 앱이 화면 뒤로 가면 pause, 돌아오면 다시 POST(takeover 없이) → 그사이 다른 기기가 넘겨받았으면 409.
//  - 앱은 화면에 있는 동안 30초마다 「아직 여기 있어요」를 보내고, 90초 소식이 없으면 감춘다
//    (아이폰은 뒤로 갈 때 pause 를 못 보내고 멈출 수 있음). 12시간 지난 행은 삭제. 이력은 남기지 않음.
//  - 같은 기기의 갱신은 8초에 1번까지(넘겨받기·재개는 예외).
import type { FastifyInstance, FastifyRequest, preHandlerHookHandler } from 'fastify';
import { db } from './db.js';

db.exec(`
  CREATE TABLE IF NOT EXISTS trip_live (
    uid        TEXT PRIMARY KEY,
    name       TEXT NOT NULL,
    lat        REAL NOT NULL,
    lng        REAL NOT NULL,
    acc        REAL,
    started_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  );
`);
{
  const cols = new Set((db.prepare('PRAGMA table_info(trip_live)').all() as { name: string }[]).map((c) => c.name));
  if (!cols.has('dev')) db.exec("ALTER TABLE trip_live ADD COLUMN dev TEXT NOT NULL DEFAULT ''");
  if (!cols.has('paused')) db.exec('ALTER TABLE trip_live ADD COLUMN paused INTEGER NOT NULL DEFAULT 0');
}

export const LIVE_SHOW_MS = 90 * 1000;              // 이보다 오래 소식이 없으면 지도에서 감춤
export const LIVE_STALE_MS = 12 * 60 * 60 * 1000;   // 이보다 오래되면 행 삭제
const MIN_GAP_MS = 8_000;
const DEV_RE = /^[A-Za-z0-9_-]{8,40}$/;
const ctrl = (v: unknown, max: number) =>
  [...String(v ?? '').replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, '').trim()].slice(0, max).join('');

type Row = { uid: string; name: string; lat: number; lng: number; acc: number | null; started_at: number; updated_at: number; dev: string; paused: number };

export function registerLiveRoutes(
  app: FastifyInstance,
  api: string,
  h: { requireTripAuth: preHandlerHookHandler; requireSameOrigin: preHandlerHookHandler; user: (req: FastifyRequest) => { id: number; name: string | null } }
) {
  const write = [h.requireSameOrigin, h.requireTripAuth];
  const getRow = (uid: string) => db.prepare('SELECT uid, name, lat, lng, acc, started_at, updated_at, dev, paused FROM trip_live WHERE uid = ?').get(uid) as Row | undefined;

  app.get(`${api}/live`, { preHandler: h.requireTripAuth }, async (req) => {
    const now = Date.now(), me = String(h.user(req).id);
    db.prepare('DELETE FROM trip_live WHERE updated_at < ?').run(now - LIVE_STALE_MS);
    const rows = db.prepare('SELECT uid, name, lat, lng, acc, started_at, updated_at, dev, paused FROM trip_live WHERE paused = 0 AND updated_at >= ? ORDER BY started_at')
      .all(now - LIVE_SHOW_MS) as Row[];
    const mine = getRow(me);
    return {
      now,
      people: rows.map((r) => ({ uid: r.uid, name: r.name, lat: r.lat, lng: r.lng, acc: r.acc, updatedAt: r.updated_at, startedAt: r.started_at, me: r.uid === me })),
      myDev: mine ? mine.dev : null,   // 내 계정에서 지금 알리는 기기(다른 기기가 넘겨받았는지 확인용)
    };
  });

  app.post(`${api}/live`, { preHandler: write, bodyLimit: 2 * 1024 }, async (req, reply) => {
    const u = h.user(req), uid = String(u.id), b = (req.body ?? {}) as any, now = Date.now();
    const lat = Number(b.lat), lng = Number(b.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return reply.code(400).send({ error: '위치가 올바르지 않아요' });
    const dev = typeof b.dev === 'string' && DEV_RE.test(b.dev) ? b.dev : '';
    if (!dev) return reply.code(400).send({ error: 'bad dev' });
    const takeover = b.takeover === true;
    const acc = Number.isFinite(Number(b.acc)) && Number(b.acc) >= 0 ? Math.min(Math.round(Number(b.acc)), 100000) : null;
    const name = ctrl(b.nick, 12) || ctrl(u.name, 12) || '가족';
    const prev = getRow(uid);
    if (prev && prev.dev && prev.dev !== dev && !takeover)
      return reply.code(409).send({ error: 'other-device', message: '다른 기기에서 내 위치 알리기를 켰어요' });
    if (prev && prev.dev === dev && !prev.paused && !takeover && now - prev.updated_at < MIN_GAP_MS) return { ok: true, throttled: true };
    db.prepare(`INSERT INTO trip_live (uid, name, lat, lng, acc, started_at, updated_at, dev, paused) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)
                ON CONFLICT(uid) DO UPDATE SET name = excluded.name, lat = excluded.lat, lng = excluded.lng, acc = excluded.acc,
                  updated_at = excluded.updated_at, dev = excluded.dev, paused = 0,
                  started_at = CASE WHEN trip_live.dev = excluded.dev THEN trip_live.started_at ELSE excluded.started_at END`)
      .run(uid, name, lat, lng, acc, now, now, dev);
    return { ok: true };
  });

  app.post(`${api}/live/pause`, { preHandler: write, bodyLimit: 1024 }, async (req) => {
    const dev = (req.body as any)?.dev;
    if (typeof dev === 'string' && DEV_RE.test(dev)) db.prepare('UPDATE trip_live SET paused = 1 WHERE uid = ? AND dev = ?').run(String(h.user(req).id), dev);
    return { ok: true };
  });

  app.delete(`${api}/live`, { preHandler: write }, async (req) => {
    const uid = String(h.user(req).id), dev = (req.query as any)?.dev;
    // 이 기기가 알리는 중일 때만 지운다(다른 기기가 넘겨받은 뒤 예전 기기에서 끄더라도 새 기기 공유는 유지)
    if (typeof dev === 'string' && DEV_RE.test(dev)) db.prepare('DELETE FROM trip_live WHERE uid = ? AND dev = ?').run(uid, dev);
    else db.prepare('DELETE FROM trip_live WHERE uid = ?').run(uid);
    return { ok: true };
  });
}
