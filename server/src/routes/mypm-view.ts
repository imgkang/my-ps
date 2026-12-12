// 앱(모바일) 화면용 조회 — 서버가 계산한 결과를 돌려준다(계산식은 서버 전용).
//   GET /api/mypm/records?acc=<계좌id>  → 계좌기록(기록별 평가액·원금·기간손익·기간수익률, 연도별 요약)
import type { FastifyInstance } from 'fastify';
import { db } from '../db.js';
import { requireAuth, userId } from '../auth.js';
import { getAccountSnapshots } from '../derived-store.js';
import { computeRecords } from '../compute/records.js';

export default async function mypmViewRoutes(app: FastifyInstance) {
  app.addHook('preHandler', requireAuth);

  app.get('/api/mypm/records', async (req) => {
    const uid = userId(req);
    const acc = String((req.query as any)?.acc || '') || null;
    const row = db.prepare('SELECT version, json FROM data_bundle WHERE user_id = ?').get(uid) as { version: number; json: string } | undefined;
    if (!row) return { dataVersion: 0, accIds: [], records: [], years: [] };
    let mypm: any = {};
    try { mypm = JSON.parse(row.json)?.mypm || {}; } catch { /* 깨진 번들 → 빈 결과 */ }
    return { dataVersion: row.version, ...computeRecords(mypm, getAccountSnapshots(uid, 'mypm'), acc) };
  });
}
