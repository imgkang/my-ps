// 앱(모바일) 화면용 조회 — 서버가 계산한 결과를 돌려준다(계산식은 서버 전용).
//   GET /api/mypm/records?acc=<계좌id>  → 계좌기록(기록별 평가액·원금·기간손익·기간수익률, 연도별 요약)
//   GET /api/mypm/dividends?year=YYYY   → 배당기록(실제+자동 추정, 월별·종목별·계좌별, 투자배당률, 기록 목록)
import type { FastifyInstance } from 'fastify';
import { db } from '../db.js';
import { requireAuth, userId } from '../auth.js';
import { getAccountSnapshots } from '../derived-store.js';
import { computeRecords } from '../compute/records.js';
import { computeDividends, etfIndex } from '../compute/dividends.js';
import { resolve } from 'node:path';

// 서버는 server/ 에서 실행 — 저장소 루트의 ETF 분배금 자료
const ETF_PATH = resolve(process.cwd(), '..', 'etf_distributions.json');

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

  app.get('/api/mypm/dividends', async (req) => {
    const uid = userId(req);
    const now = new Date();
    const y = Number((req.query as any)?.year) || now.getFullYear();
    const year = Math.min(Math.max(y, 2000), 2100);
    const row = db.prepare('SELECT version, json FROM data_bundle WHERE user_id = ?').get(uid) as { version: number; json: string } | undefined;
    let mypm: any = {};
    if (row) { try { mypm = JSON.parse(row.json)?.mypm || {}; } catch { /* 깨진 번들 */ } }
    return { dataVersion: row?.version ?? 0, ...computeDividends(mypm, etfIndex(ETF_PATH), year, now) };
  });
}
