// 가족여행 앱 「내 위치 알리기」 — 켠 가족끼리 서로의 현재 위치를 한 지도에서 본다.
//   GET    /trip/api/live   → { people: [{ uid, name, lat, lng, acc, updatedAt, startedAt, me }] }  (멤버 모두)
//   POST   /trip/api/live   → { lat, lng, acc?, nick? }  켜기·위치 갱신 (본인 것만)
//   DELETE /trip/api/live   → 끄기(내 위치를 서버에서 즉시 삭제)
// - 웹앱은 화면이 꺼지거나 앱이 뒤로 가면 위치를 보낼 수 없다 → 마지막 위치와 「N분 전」을 보여 주고,
//   2시간 동안 갱신이 없으면 자동으로 감춘다(행 삭제). 위치 기록(이력)은 남기지 않고 최신 1건만 둔다.
// - 같은 사람의 갱신은 8초에 1번까지.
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

export const LIVE_STALE_MS = 2 * 60 * 60 * 1000;
const MIN_GAP_MS = 8_000;
const ctrl = (v: unknown, max: number) =>
  [...String(v ?? '').replace(/[\u0000-\u001F\u007F-\u009F\u2028\u2029]/g, '').trim()].slice(0, max).join('');

type Row = { uid: string; name: string; lat: number; lng: number; acc: number | null; started_at: number; updated_at: number };

export function registerLiveRoutes(
  app: FastifyInstance,
  api: string,
  h: { requireTripAuth: preHandlerHookHandler; requireSameOrigin: preHandlerHookHandler; user: (req: FastifyRequest) => { id: number; name: string | null } }
) {
  const write = [h.requireSameOrigin, h.requireTripAuth];

  app.get(`${api}/live`, { preHandler: h.requireTripAuth }, async (req) => {
    const now = Date.now(), me = String(h.user(req).id);
    db.prepare('DELETE FROM trip_live WHERE updated_at < ?').run(now - LIVE_STALE_MS);
    const rows = db.prepare('SELECT uid, name, lat, lng, acc, started_at, updated_at FROM trip_live ORDER BY started_at').all() as Row[];
    return { now, people: rows.map((r) => ({ uid: r.uid, name: r.name, lat: r.lat, lng: r.lng, acc: r.acc, updatedAt: r.updated_at, startedAt: r.started_at, me: r.uid === me })) };
  });

  app.post(`${api}/live`, { preHandler: write, bodyLimit: 2 * 1024 }, async (req, reply) => {
    const u = h.user(req), uid = String(u.id), b = (req.body ?? {}) as any, now = Date.now();
    const lat = Number(b.lat), lng = Number(b.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return reply.code(400).send({ error: '위치가 올바르지 않아요' });
    const acc = Number.isFinite(Number(b.acc)) && Number(b.acc) >= 0 ? Math.min(Math.round(Number(b.acc)), 100000) : null;
    const name = ctrl(b.nick, 12) || ctrl(u.name, 12) || '가족';
    const prev = db.prepare('SELECT updated_at FROM trip_live WHERE uid = ?').get(uid) as { updated_at: number } | undefined;
    if (prev && now - prev.updated_at < MIN_GAP_MS) return { ok: true, throttled: true };
    db.prepare(`INSERT INTO trip_live (uid, name, lat, lng, acc, started_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(uid) DO UPDATE SET name = excluded.name, lat = excluded.lat, lng = excluded.lng, acc = excluded.acc, updated_at = excluded.updated_at`)
      .run(uid, name, lat, lng, acc, now, now);
    return { ok: true };
  });

  app.delete(`${api}/live`, { preHandler: write }, async (req) => {
    db.prepare('DELETE FROM trip_live WHERE uid = ?').run(String(h.user(req).id));
    return { ok: true };
  });
}
