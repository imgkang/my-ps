// 사용 수준 승급 추천 기준 — 관리자 화면에서 설정, 앱이 시작할 때 받아 쓴다.
// app_meta.level_suggest_rules 에 JSON 으로 저장 (민감정보 아님).
import { db } from './db.js';

export type LevelRule = { deposits: number; plans: number; scenarios: number; trades: number };
export type LevelRules = { '2': LevelRule; '3': LevelRule };

// 기본값: 입문→적응 = 원금기록·적립계획·인출 시나리오, 적응→숙련 = 포트폴리오 거래 횟수 (0 = 그 항목은 안 봄)
export const DEFAULT_LEVEL_RULES: LevelRules = {
  '2': { deposits: 3, plans: 1, scenarios: 1, trades: 0 },
  '3': { deposits: 0, plans: 0, scenarios: 0, trades: 5 },
};
const KEY = 'level_suggest_rules';
const FIELDS: (keyof LevelRule)[] = ['deposits', 'plans', 'scenarios', 'trades'];

function clean(r: any, def: LevelRule): LevelRule {
  const out = { ...def };
  for (const f of FIELDS) {
    const n = Math.floor(Number(r?.[f]));
    if (Number.isFinite(n)) out[f] = Math.max(0, Math.min(9999, n));
  }
  return out;
}

export function getLevelRules(): LevelRules {
  let saved: any = null;
  try {
    const row = db.prepare('SELECT value FROM app_meta WHERE key = ?').get(KEY) as { value: string } | undefined;
    if (row) saved = JSON.parse(row.value);
  } catch { saved = null; }
  return { '2': clean(saved?.['2'], DEFAULT_LEVEL_RULES['2']), '3': clean(saved?.['3'], DEFAULT_LEVEL_RULES['3']) };
}

export function setLevelRules(input: any): LevelRules {
  const cur = getLevelRules();
  const next: LevelRules = { '2': clean(input?.['2'], cur['2']), '3': clean(input?.['3'], cur['3']) };
  db.prepare('INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(KEY, JSON.stringify(next));
  return next;
}
