// 이름 붙인 전체 데이터 백업 — 사용자가 원할 때 저장하고 불러온다(동기화 번들과 별개 보관).
//   GET    /api/backups        → [{ id, name, size, appVer, createdAt }]  (본문 제외)
//   POST   /api/backups        { name, bundle, appVer } → { id, ... }
//   GET    /api/backups/:id    → 저장된 번들 JSON
//   DELETE /api/backups/:id    → { ok }
import type { FastifyInstance } from 'fastify';
import { db } from '../db.js';
import { requireAuth, userId } from '../auth.js';

export const MAX_BACKUPS = 20;                   // 사용자당 보관 개수
const MAX_BYTES = 20 * 1024 * 1024;              // 백업 1개 최대 크기

type Row = { id: number; name: string; size: number; app_ver: string | null; created_at: string };
const toItem = (r: Row) => ({ id: r.id, name: r.name, size: r.size, appVer: r.app_ver, createdAt: r.created_at });

export default async function backupRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/api/backups', async (req) => {
    const rows = db.prepare(
      'SELECT id, name, size, app_ver, created_at FROM data_backups WHERE user_id = ? ORDER BY created_at DESC, id DESC'
    ).all(userId(req)) as Row[];
    return { max: MAX_BACKUPS, items: rows.map(toItem) };
  });

  app.post('/api/backups', { bodyLimit: MAX_BYTES + 64 * 1024 }, async (req, reply) => {
    const uid = userId(req);
    const body = req.body as any;
    const bundle = body?.bundle;
    if (!bundle || typeof bundle !== 'object' || Array.isArray(bundle)) {
      return reply.code(400).send({ error: 'invalid bundle' });
    }
    const name = String(body?.name ?? '').trim().slice(0, 60) || '백업';
    const appVer = body?.appVer ? String(body.appVer).slice(0, 20) : null;
    const json = JSON.stringify(bundle);
    const size = Buffer.byteLength(json, 'utf8');
    if (size > MAX_BYTES) return reply.code(413).send({ error: 'too large', size });
    const cnt = (db.prepare('SELECT COUNT(*) AS n FROM data_backups WHERE user_id = ?').get(uid) as { n: number }).n;
    if (cnt >= MAX_BACKUPS) {
      return reply.code(409).send({ error: 'limit', max: MAX_BACKUPS });
    }
    const now = new Date().toISOString();
    const info = db.prepare(
      'INSERT INTO data_backups (user_id, name, json, size, app_ver, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(uid, name, json, size, appVer, now);
    return { ok: true, item: toItem({ id: Number(info.lastInsertRowid), name, size, app_ver: appVer, created_at: now }) };
  });

  app.get('/api/backups/:id', async (req, reply) => {
    const id = Number((req.params as any).id);
    const row = db.prepare('SELECT json FROM data_backups WHERE id = ? AND user_id = ?').get(id, userId(req)) as
      | { json: string } | undefined;
    if (!row) return reply.code(404).send({ error: 'not found' });
    reply.header('Content-Type', 'application/json; charset=utf-8');
    return row.json;
  });

  app.delete('/api/backups/:id', async (req, reply) => {
    const id = Number((req.params as any).id);
    const r = db.prepare('DELETE FROM data_backups WHERE id = ? AND user_id = ?').run(id, userId(req));
    if (!r.changes) return reply.code(404).send({ error: 'not found' });
    return { ok: true };
  });
}
