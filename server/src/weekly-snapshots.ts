// 자동 계좌기록(주간 스냅샷) 실행·보충.
//   - 정규 실행: scheduler 의 cron (KR 금 15:50 / US 토 06:30 KST)
//   - 보충 실행: 서버 시작 직후 + 매시간, 이번 주 마감 이후 기록이 없으면 지금 시세로 기록
//     (PC 절전·재시작 등으로 정규 실행 시각을 놓친 경우 대비)
//   - 수동 실행: admin.html 「지금 계좌기록 찍기」
import { db } from './db.js';
import { recordWeeklySnapshot } from './derived-store.js';

type Market = 'kr' | 'us';
type App = 'mypm' | 'kd' | 'nk';

const KST_MS = 9 * 3600 * 1000; // KST 는 서머타임 없음

// KST 기준 시각 성분 (Date 를 +9h 이동 후 UTC getter 사용)
function kstParts(now = new Date()) {
  const k = new Date(now.getTime() + KST_MS);
  return { k, dow: k.getUTCDay(), min: k.getUTCHours() * 60 + k.getUTCMinutes() };
}
function ymd(k: Date): string {
  return k.toISOString().slice(0, 10);
}
export function kstDay(now = new Date()): string {
  return ymd(kstParts(now).k);
}

// 시장별 주간 마감 규칙
//   dueDow/dueMin : 정규 기록 시각 (요일, 분)
//   holdUntil     : 마감 후 다음 장 시작 전까지(시세 변동 없음) — 이 구간의 보충 기록은 마감일 날짜로 붙인다
const RULES: Record<Market, { apps: App[]; dueDow: number; dueMin: number; holdUntil: (dow: number, min: number) => boolean }> = {
  // 국내: 금 15:50 마감 → 월 09:00 개장 전까지 보류
  kr: {
    apps: ['mypm', 'kd'], dueDow: 5, dueMin: 15 * 60 + 50,
    holdUntil: (dow, min) => dow === 5 || dow === 6 || dow === 0 || (dow === 1 && min < 9 * 60),
  },
  // 미국: 토 06:30 (금요일 종가 후) → 월 22:00(KST, 미국 월요일 개장 전)까지 보류
  us: {
    apps: ['nk'], dueDow: 6, dueMin: 6 * 60 + 30,
    holdUntil: (dow, min) => dow === 6 || dow === 0 || (dow === 1 && min < 22 * 60),
  },
};

// 가장 최근에 지나간 정규 기록 시각의 KST 날짜와, 지금 보충 기록 시 붙일 날짜.
export function dueInfo(market: Market, now = new Date()): { dueDay: string; labelDay: string } {
  const r = RULES[market];
  const { k, dow, min } = kstParts(now);
  let back = (dow - r.dueDow + 7) % 7;
  if (back === 0 && min < r.dueMin) back = 7;
  const due = new Date(k.getTime() - back * 86400000);
  const dueDay = ymd(due);
  const labelDay = back < 7 && r.holdUntil(dow, min) ? dueDay : ymd(k);
  return { dueDay, labelDay };
}

function bundleUsers(): number[] {
  return (db.prepare('SELECT user_id FROM data_bundle').all() as { user_id: number }[]).map(u => u.user_id);
}

async function recordFor(userId: number, day: string, markets: Market[], apps: App[], tag: string): Promise<string[]> {
  try {
    const recorded = await recordWeeklySnapshot(userId, day, { markets, apps });
    // 보충 실행에서 기록할 데이터가 없으면(예: NonK 미사용) 매시간 로그가 쌓이지 않도록 생략
    if (recorded.length || !tag.startsWith('catch-up'))
      console.log(`[weekly snapshot] ${tag} user=${userId} day=${day} apps=${recorded.join(',') || '(없음)'}`);
    return recorded;
  } catch (e: any) {
    console.error(`[weekly snapshot] ${tag} user=${userId} day=${day} 실패:`, e?.message);
    return [];
  }
}

// 정규 cron 실행: 모든 사용자에 대해 오늘 날짜로 기록.
export async function recordWeeklyAll(markets: Market[], apps: App[]): Promise<void> {
  const day = kstDay();
  for (const uid of bundleUsers()) await recordFor(uid, day, markets, apps, 'cron');
}

// 보충 실행: 이번 주 마감 이후 기록이 하나도 없는 사용자만 지금 시세로 기록.
let _catchupRunning = false;
export async function ensureWeeklySnapshots(now = new Date()): Promise<void> {
  if (_catchupRunning) return;
  _catchupRunning = true;
  try {
    for (const market of ['kr', 'us'] as Market[]) {
      const { apps } = RULES[market];
      const { dueDay, labelDay } = dueInfo(market, now);
      const placeholders = apps.map(() => '?').join(',');
      const has = db.prepare(
        `SELECT 1 FROM account_snapshots WHERE user_id = ? AND app IN (${placeholders}) AND day >= ? LIMIT 1`,
      );
      for (const uid of bundleUsers()) {
        if (has.get(uid, ...apps, dueDay)) continue;
        await recordFor(uid, labelDay, [market], apps, `catch-up(${market}, 마감 ${dueDay})`);
      }
    }
  } catch (e: any) {
    console.error('[weekly snapshot] catch-up 오류:', e?.message);
  } finally {
    _catchupRunning = false;
  }
}

// 수동 실행(admin): 모든 사용자·모든 앱을 지금 시세로 오늘 날짜에 기록(같은 날짜면 갱신).
export async function recordSnapshotsNow(): Promise<{ day: string; results: { userId: number; apps: string[] }[] }> {
  const day = kstDay();
  const results: { userId: number; apps: string[] }[] = [];
  for (const uid of bundleUsers()) {
    results.push({ userId: uid, apps: await recordFor(uid, day, ['kr', 'us'], ['mypm', 'kd', 'nk'], 'manual') });
  }
  return { day, results };
}
