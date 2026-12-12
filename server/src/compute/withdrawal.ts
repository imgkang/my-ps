// 인출 시뮬레이션 — 연도별 인출/세금/공적연금 투영 알고리즘 (서버 전용, 독점 로직).
//
// 프론트(index.html)의 computeWithdrawalSim() 중 "투영 루프" 부분을 그대로 이식한 것이다.
// 초기 잔액(initState) 산출·계좌평가 같은 데이터 수집은 클라이언트에 남고, 여기서는
// 그 결과(initState)와 스칼라 입력만 받아 순수 함수로 시뮬레이션한다.
//
// ⚠️ 이 파일의 계산식은 클라이언트로 다시 노출되어선 안 된다(알고리즘 숨김 목적).

const PENSION_THRESHOLD = 15_000_000; // 연 1500만원 사적연금 임계치

export interface AccState {
  anse: number;
  dcPrincipal: number;
  regular: number;
  total: number;
}

export interface Period {
  startYear: number;
  type?: string;            // 'fixed' | 'nominal' | 'pct' | 'drain'(고정가치로 계산, 금액은 solveDrain이 결정)
  totalAmount?: number;     // 만/월 (×120,000 = 연 원)
  myAmount?: number;
  wifeAmount?: number;
  wifeContrib?: string;     // 'fixed' | 'topup' | 'ratio' | 'drain'
  drainYear?: number;       // type='drain': 이 연도 말까지 사적자산 소진
  wifeDrainYear?: number;   // wifeContrib='drain': 배우자 계좌 소진 연도
  wifeRatio?: number;       // %
  splitValType?: string;    // 아내 고정·본인 고정 금액 기준: 'pv'(현재가치, 물가 반영) | 'nominal'(명목). 미설정이면 구간 유형을 따름
  pct?: number;             // 인출율 %
  publicPensionMode?: string; // 'include' | 'add'
}

export interface PensionCfg {
  use?: boolean;
  startYear?: number;
  startMonth?: number;
  delayYears?: number;
  earlyYears?: number;
  monthlyManwon?: number;
  // 국민연금 과세 조정 (np 만 사용)
  taxRatio?: number;        // 과세 비율(%) — 2002년 이후 납입분 비중. 미설정=100
  taxExemptManwon?: number; // 과세제외기여금(만원) — 소득공제 못 받은 납입 누계. 수령 첫해부터 과세분에서 먼저 차감
}

/** 국민연금 과세 비율(0~1) */
function npTaxRatio(c: PensionCfg | undefined): number {
  const v = Number(c?.taxRatio);
  return Number.isFinite(v) && c?.taxRatio != null ? Math.min(1, Math.max(0, v / 100)) : 1;
}

export interface PersonPension {
  np?: PensionCfg; // 국민연금
  gp?: PensionCfg; // 공무원연금
  sp?: PensionCfg; // 사학연금
}

// 주택연금(가구 단위, 정액형): 명목 고정 월액, 비과세. 공적연금처럼 포함/가산 설정을 따른다.
export interface HousingPensionCfg {
  use?: boolean;
  startYear?: number;
  startMonth?: number;
  monthlyManwon?: number;
}

// 건강보험료(은퇴 후 지역가입자, 가구 단위)
//   소득분 = 공적연금 × 반영률(연금소득 50%) × 보험료율, 재산분 = 입력 월액(현재가치, 물가연동)
//   장기요양보험료 = 건보료 × 장기요양률. 사적연금(연금계좌)·퇴직소득·주택연금은 부과 대상 아님.
//   dependent=true 이면 각자 공적연금이 연 2,000만원 이하인 해는 피부양자로 0원.
export interface HealthInsCfg {
  use?: boolean;
  dependent?: boolean;
  propertyMonthlyManwon?: number; // 재산분 월 보험료(만원, 현재가치)
  rate?: number;                  // 건강보험료율(%) — 2026년 7.19
  ltcRate?: number;               // 장기요양보험료(건보료 대비 %) — 2026년 13.14
  pubIncomeRatio?: number;        // 공적연금 소득 반영률(%) — 50
  minMonthlyWon?: number;         // 최저보험료(월, 원, 현재가치) — 2026년 20,160
  propTaxBaseManwon?: number;     // 피부양자 재산요건용 재산세 과세표준 합계(만원, 현재가치, 본인 명의 가정)
}
export const HI_DEPENDENT_LIMIT_WON = 20_000_000;      // 피부양자 소득요건(각자 연 2,000만원)
export const HI_DEP_PROP_LOW_WON = 540_000_000;        // 재산 과표 5.4억 이하 → 충족
export const HI_DEP_PROP_HIGH_WON = 900_000_000;       // 5.4억 초과~9억 이하 → 연소득 1,000만원 이하일 때만
export const HI_DEP_PROP_INC_WON = 10_000_000;

export interface DepositPlanEntry {
  depositWon: number;     // getMonthlyPlanYearEndValueWon(accId, yr, r)
  totalSimpleMw: number;  // getMonthlyPlanIncrManwon(accId, yr)
  anseSimpleMw: number;   // getMonthlyPlanAnseIncrManwon(accId, yr)
}

export interface WithdrawalInput {
  years: number[];
  startYear: number;
  todayYear: number;
  npCurrentYear: number;

  r: number;     // 연수익률 (소수)
  inf: number;   // 물가상승률 (소수)
  epTR: number;  // 초과분 연금세율 (소수)
  npTR: number;  // 공적연금세율 (소수)

  myBY: number;
  wifeBY: number;
  hasWife: boolean;

  // 퇴직소득세 (본인 기준) 및 연차감면
  myRTR_base: number;
  myB10: number;
  myB20: number;
  myB30: number;

  basicWithdraw: number; // 만원/년 (×1,000,000 = 원)

  // getPTR 용 연금소득세율 (소수)
  pensionTaxRates: { u70: number; m7080: number; o80: number };

  periods: Period[];
  maxYear: number; // 마지막 구간 종료연도 파생용 (_maxYear)

  allAccIds: string[];
  // 늦게 인출을 시작하는 사람의 계좌: year 해 시작 시점에 state 로 합류 (그 전에는 0, 표시 안 함)
  lateStart?: Record<string, { year: number; state: AccState }>;
  myWithdrawIds: string[];
  activeWifeIds: string[];
  wifeBaseAccIds: string[]; // WIFE_ACC_IDS
  wifeExtraIds: string[];
  dcAccIds: string[];       // DC_ACC_IDS 멤버

  initState: Record<string, AccState>;
  depositPlan: Record<string, Record<string, DepositPlanEntry>>; // [accId][yr]

  myPension: PersonPension;
  wifePension: PersonPension;
  housing?: HousingPensionCfg;
  health?: HealthInsCfg;
  // 인출기록(앱): 확정한 달의 실제 인출액. [연도] → { n: 확정한 달 수, acc: 계좌별 실제 인출 합계(원) }
  //   그해 계좌별 인출 = 실제 합계 + 계획 인출 × (12 − n)/12 — 남은 달은 계획대로 꺼낸다고 본다
  actuals?: Record<string, { n: number; acc: Record<string, number> }>;
}

export interface YearWithdrawal {
  anseOut: number;
  dcOut: number;
  regularOut: number;
  pensionTax?: number;
}

export interface YearSummary {
  myNP: number; wifeNP: number;
  myGP?: number; mySP?: number; wifeGP?: number; wifeSP?: number;
  myPublicInc: number; wifePublicInc: number;
  myNpTaxable?: number; wifeNpTaxable?: number; // 국민연금 과세분(과세비율·과세제외기여금 반영 후)
  housingInc?: number;  // 주택연금(명목·비과세)
  healthIns?: number;   // 건강보험료(장기요양 포함, 연간)
  healthDep?: boolean;  // 피부양자 적용(0원)
  healthDepFail?: 'income' | 'property' | 'property-income'; // 피부양 가능 설정인데 탈락한 사유
  target: number; totalPriv: number; totalInc: number;
  retireTax: number; pensionTax: number; npTax: number; totalTax: number;
  retireTaxRateEff?: number;
  shortfall: number; inflFactor: number;
  myUnmet?: number; wifeUnmet?: number; // 잔고 부족으로 못 꺼낸 세전 금액(원)
}

export interface WithdrawalResult {
  years: number[];
  withdrawals: Record<string, Record<string, YearWithdrawal>>;
  balances: Record<string, Record<string, AccState> | null>;
  summary: Record<string, YearSummary>;
  initState: Record<string, AccState>;
  allAccIds: string[];
  startYear: number;
  wifeExtraIds: string[];
  lateStart?: Record<string, { year: number; state: AccState }>;
  debug?: string[];
  drainSolved?: DrainSolved[];
  planned?: Record<string, Record<string, number>>;   // 인출기록이 있는 해: 기록 반영 전 계획 인출(계좌별 원)
}

export interface DrainSolved {
  idx: number;            // periods 배열 인덱스(입력 순서)
  total?: number;         // type='drain' 해: 총인출 만/월(현재가치)
  wife?: number;          // wifeContrib='drain' 해: 배우자 만/월(현재가치)
  capped?: boolean;       // 탐색 상한 도달
  myPub?: number;         // 본인 공적연금 월액(만원, 현재가치·세후, 개시 후 기준)
  wifePub?: number;
  myPubFrom?: number;     // 공적연금 개시 연도(가장 이른 것)
  wifePubFrom?: number;
  housing?: number;       // 주택연금 월액(만원, 명목 고정)
  housingFrom?: number;
  infeasible?: boolean;   // 0원이어도 부족 발생(다른 구간 설정 탓)
}

export function simulateWithdrawal(input: WithdrawalInput): WithdrawalResult {
  const {
    years, startYear, todayYear, npCurrentYear,
    r, inf, epTR, npTR, myBY, wifeBY, hasWife,
    myRTR_base, myB10, myB20, myB30, basicWithdraw,
    periods, maxYear, allAccIds, myWithdrawIds, activeWifeIds,
    wifeBaseAccIds, wifeExtraIds, dcAccIds, initState, depositPlan,
    myPension, wifePension,
  } = input;

  const debug: string[] = [];
  const _wdLog = (...parts: unknown[]) => {
    debug.push(parts.map((p) => (typeof p === 'string' ? p : JSON.stringify(p))).join(' '));
  };

  const DC = new Set(dcAccIds);
  const WIFE_BASE = new Set(wifeBaseAccIds);
  const wifeExtraSet = new Set(wifeExtraIds);
  const getActiveWifeAccIds = () => activeWifeIds;

  const PTR = input.pensionTaxRates;
  const getPTR = (birthYear: number, yr: number): number => {
    if (!birthYear) return PTR.o80;
    const age = yr - birthYear;
    if (age < 70) return PTR.u70;
    if (age < 80) return PTR.m7080;
    return PTR.o80;
  };

  // state 는 initState 의 깊은 복사본(initState 자체는 변형하지 않고 그대로 반환).
  const state: Record<string, AccState> = {};
  for (const accId of allAccIds) state[accId] = { ...initState[accId] };

  const withdrawals: Record<string, Record<string, YearWithdrawal>> = {};
  const planned: Record<string, Record<string, number>> = {};
  const balances: Record<string, Record<string, AccState> | null> = {};
  const summary: Record<string, YearSummary> = {};

  // 끝연도 자동 파생 (구간i+1의 시작-1, 마지막은 maxYear)
  const _sortedP = [...(periods || [])].sort((a, b) => a.startYear - b.startYear);
  const periodsWithEnd = _sortedP.map((p, i) => ({
    ...p,
    derivedEndYear: i < _sortedP.length - 1 ? _sortedP[i + 1].startYear - 1 : maxYear,
  }));

  const dep = (accId: string, yr: number): DepositPlanEntry | undefined =>
    depositPlan[accId]?.[String(yr)];

  // 국민연금 과세제외기여금 잔액(원, 명목) — 수령하는 해마다 과세분에서 먼저 차감해 소진
  const myNpRatio = npTaxRatio(myPension.np), wifeNpRatio = npTaxRatio(wifePension.np);
  let myNpExemptRem = Math.max(0, Number(myPension.np?.taxExemptManwon) || 0) * 10000;
  let wifeNpExemptRem = Math.max(0, Number(wifePension.np?.taxExemptManwon) || 0) * 10000;

  for (const yr of years) {
    withdrawals[yr] = {};
    for (const accId of allAccIds) withdrawals[yr][accId] = { anseOut: 0, dcOut: 0, regularOut: 0, pensionTax: 0 };

    // 인출 시작 전 구간: 수익률 미적용, 빈 잔액 기록 후 skip
    if (yr < startYear) {
      for (const accId of allAccIds) withdrawals[yr][accId] = { anseOut: 0, dcOut: 0, regularOut: 0 };
      summary[yr] = { myNP: 0, wifeNP: 0, myPublicInc: 0, wifePublicInc: 0, target: 0, totalPriv: 0, totalInc: 0,
        retireTax: 0, pensionTax: 0, npTax: 0, totalTax: 0, shortfall: 0, inflFactor: 1 };
      balances[yr] = null; // null = 연간계획 미표시 (blank)
      continue;
    }

    // 0. 늦게 시작하는 사람의 계좌 합류 (전년도 말 연간계획 잔액, 계좌통합 반영)
    if (input.lateStart) {
      for (const accId of allAccIds) {
        const ls = input.lateStart[accId];
        if (ls && ls.year === yr) state[accId] = { ...ls.state };
      }
    }

    // 1. 수익률 적용
    for (const accId of allAccIds) {
      if (WIFE_BASE.has(accId) && yr < startYear) continue;
      const s = state[accId];
      const gain = s.total * r;
      s.regular += gain; s.total += gain;
    }

    // 1.5. 적립계획 입금 (savings plan deposits for this year)
    for (const accId of allAccIds) {
      const s = state[accId];
      const dp = dep(accId, yr);
      const depositWon = dp?.depositWon || 0;
      if (depositWon <= 0) continue;
      const totalSimpleMw = dp!.totalSimpleMw;
      const anseSimpleMw = dp!.anseSimpleMw;
      const anseWon = totalSimpleMw > 0 ? depositWon * (anseSimpleMw / totalSimpleMw) : 0;
      s.anse += anseWon;
      s.regular += depositWon - anseWon;
      s.total += depositWon;
    }

    // 2. 공적연금 (국민연금 + 공무원연금 + 사학연금, 물가연동, 시작월 반영)
    // 나 국민연금
    const myNPCfg = myPension.np || {};
    const myNPUse = myNPCfg.use !== false && (myNPCfg.startYear || 0) > 0;
    const myNPActualYear = (myNPCfg.startYear || 0) + (myNPCfg.delayYears || 0);
    const myNPMonths = myNPUse ? (yr > myNPActualYear ? 12 : yr === myNPActualYear ? 13 - (myNPCfg.startMonth || 1) : 0) : 0;
    const myNP = myNPMonths > 0
      ? (myNPCfg.monthlyManwon || 0) * 10000 * myNPMonths * Math.pow(1 + inf, yr - npCurrentYear)
        * (1 + 0.072 * (myNPCfg.delayYears || 0)) * (1 - 0.06 * (myNPCfg.earlyYears || 0))
      : 0;
    // 나 공무원연금
    const myGPCfg = myPension.gp || {};
    const myGPUse = !!myGPCfg.use && (myGPCfg.startYear || 0) > 0;
    const myGPMonths = myGPUse ? (yr > (myGPCfg.startYear || 0) ? 12 : yr === myGPCfg.startYear ? 13 - (myGPCfg.startMonth || 1) : 0) : 0;
    const myGP = myGPMonths > 0
      ? (myGPCfg.monthlyManwon || 0) * 10000 * myGPMonths * Math.pow(1 + inf, yr - npCurrentYear)
        * (1 - 0.06 * (myGPCfg.earlyYears || 0))
      : 0;
    // 나 사학연금
    const mySPCfg = myPension.sp || {};
    const mySPUse = !!mySPCfg.use && (mySPCfg.startYear || 0) > 0;
    const mySPActualYear = (mySPCfg.startYear || 0) + (mySPCfg.delayYears || 0);
    const mySPMonths = mySPUse ? (yr > mySPActualYear ? 12 : yr === mySPActualYear ? 13 - (mySPCfg.startMonth || 1) : 0) : 0;
    const mySP = mySPMonths > 0
      ? (mySPCfg.monthlyManwon || 0) * 10000 * mySPMonths * Math.pow(1 + inf, yr - npCurrentYear)
        * (1 + 0.072 * (mySPCfg.delayYears || 0)) * (1 - 0.06 * (mySPCfg.earlyYears || 0))
      : 0;
    // 아내 국민연금
    const wifeNPCfg = wifePension.np || {};
    const wifeNPUse = wifeNPCfg.use !== false && (wifeNPCfg.startYear || 0) > 0;
    const wifeNPActualYear = (wifeNPCfg.startYear || 0) + (wifeNPCfg.delayYears || 0);
    const wifeNPMonths = wifeNPUse ? (yr > wifeNPActualYear ? 12 : yr === wifeNPActualYear ? 13 - (wifeNPCfg.startMonth || 1) : 0) : 0;
    const wifeNP = wifeNPMonths > 0
      ? (wifeNPCfg.monthlyManwon || 0) * 10000 * wifeNPMonths * Math.pow(1 + inf, yr - npCurrentYear)
        * (1 + 0.072 * (wifeNPCfg.delayYears || 0)) * (1 - 0.06 * (wifeNPCfg.earlyYears || 0))
      : 0;
    // 아내 공무원연금
    const wifeGPCfg = wifePension.gp || {};
    const wifeGPUse = !!wifeGPCfg.use && (wifeGPCfg.startYear || 0) > 0;
    const wifeGPMonths = wifeGPUse ? (yr > (wifeGPCfg.startYear || 0) ? 12 : yr === wifeGPCfg.startYear ? 13 - (wifeGPCfg.startMonth || 1) : 0) : 0;
    const wifeGP = wifeGPMonths > 0
      ? (wifeGPCfg.monthlyManwon || 0) * 10000 * wifeGPMonths * Math.pow(1 + inf, yr - npCurrentYear)
        * (1 - 0.06 * (wifeGPCfg.earlyYears || 0))
      : 0;
    // 아내 사학연금
    const wifeSPCfg = wifePension.sp || {};
    const wifeSPUse = !!wifeSPCfg.use && (wifeSPCfg.startYear || 0) > 0;
    const wifeSPActualYear = (wifeSPCfg.startYear || 0) + (wifeSPCfg.delayYears || 0);
    const wifeSPMonths = wifeSPUse ? (yr > wifeSPActualYear ? 12 : yr === wifeSPActualYear ? 13 - (wifeSPCfg.startMonth || 1) : 0) : 0;
    const wifeSP = wifeSPMonths > 0
      ? (wifeSPCfg.monthlyManwon || 0) * 10000 * wifeSPMonths * Math.pow(1 + inf, yr - npCurrentYear)
        * (1 + 0.072 * (wifeSPCfg.delayYears || 0)) * (1 - 0.06 * (wifeSPCfg.earlyYears || 0))
      : 0;
    const myPublicInc = myNP + myGP + mySP;
    const wifePublicInc = wifeNP + wifeGP + wifeSP;
    // 공적연금 세금: 국민연금은 과세비율 적용 후 과세제외기여금을 먼저 차감, 공무원·사학연금은 전액 과세
    const _npTaxable = (np: number, ratio: number, rem: number) => {
      const base = np * ratio; const used = Math.min(rem, base); return { taxable: base - used, used };
    };
    const _myNpT = _npTaxable(myNP, myNpRatio, myNpExemptRem); myNpExemptRem -= _myNpT.used;
    const _wifeNpT = _npTaxable(wifeNP, wifeNpRatio, wifeNpExemptRem); wifeNpExemptRem -= _wifeNpT.used;
    const myPubTax = (_myNpT.taxable + myGP + mySP) * npTR;
    const wifePubTax = (_wifeNpT.taxable + wifeGP + wifeSP) * npTR;
    const myNpTaxable = _myNpT.taxable, wifeNpTaxable = _wifeNpT.taxable;
    // 주택연금: 정액형(명목 고정, 물가 미반영), 비과세, 가구 소득 — 계산상 본인 몫에서 차감
    const hCfg = input.housing || {};
    const hMonths = hCfg.use && (hCfg.startYear || 0) > 0
      ? (yr > hCfg.startYear! ? 12 : yr === hCfg.startYear ? 13 - (hCfg.startMonth || 1) : 0) : 0;
    const housingInc = (hCfg.monthlyManwon || 0) * 10000 * hMonths;
    // 건강보험료(은퇴 = 인출 시작 이후 지역가입자): 공적연금·재산 기준. 사적연금 인출액과 무관.
    const hi = input.health;
    let healthIns = 0, healthDep = false;
    let healthDepFail: YearSummary['healthDepFail'];
    if (hi?.use && yr >= startYear) {
      if (hi.dependent) {
        // 피부양자: 부부 각자 소득 2,000만원 이하 + 재산 과표(물가 상승 가정) 요건. 한 명이라도 탈락하면 부부 모두 탈락.
        const propWon = (hi.propTaxBaseManwon || 0) * 10000 * Math.pow(1 + inf, yr - todayYear);
        if (myPublicInc > HI_DEPENDENT_LIMIT_WON || wifePublicInc > HI_DEPENDENT_LIMIT_WON) healthDepFail = 'income';
        else if (propWon > HI_DEP_PROP_HIGH_WON) healthDepFail = 'property';
        else if (propWon > HI_DEP_PROP_LOW_WON && myPublicInc > HI_DEP_PROP_INC_WON) healthDepFail = 'property-income';
        healthDep = !healthDepFail;
      }
      if (!healthDep) {
        // 소득분: 연소득 336만원 이하 세대는 최저보험료(하한) — 공적연금 개시 전(소득 0)에도 부과
        const incRaw = (myPublicInc + wifePublicInc) * ((hi.pubIncomeRatio ?? 50) / 100) * ((hi.rate ?? 7.19) / 100);
        const incMin = (hi.minMonthlyWon ?? 20160) * 12 * Math.pow(1 + inf, yr - todayYear);
        const incPrem = Math.max(incRaw, incMin);
        const propPrem = (hi.propertyMonthlyManwon || 0) * 10000 * 12 * Math.pow(1 + inf, yr - todayYear);
        healthIns = (incPrem + propPrem) * (1 + (hi.ltcRate ?? 13.14) / 100);
      }
    }

    // 3. 인출 목표 및 계좌별 배분
    const basic = (basicWithdraw || 0) * 1_000_000;
    const wifeBasic = basic;
    // 퇴직소득세 연차별 감면
    const _yrFromStart = yr - startYear;
    const _benefit = _yrFromStart < 10 ? myB10 : _yrFromStart < 20 ? myB20 : myB30;
    const _rTR = myRTR_base * _benefit;
    let myRemaining = 0, wifeRemaining = 0, target = 0;
    // 금액을 '고정'한 사람(아내 고정·본인 고정·소진 최대): 그 사람의 세후 금액은 정확히 맞추고,
    //   세금 보정·잔여분은 '나머지'를 내는 사람이 맡는다 (2-pass 에서 사용)
    let _fixedSide: 'my' | 'wife' | null = null;
    let _fixedNet = 0;
    let _fixedGross = false;   // 고정한 사람 몫이 세전(계좌 인출액) 고정이면 2-pass 에서 그 사람은 보정하지 않음
    if (yr < startYear) {
      myRemaining = 0; wifeRemaining = 0; target = 0;
    } else {
      const activePeriod = periodsWithEnd.find((p) => yr >= p.startYear && yr <= p.derivedEndYear);
      if (!activePeriod) {
        // 구간 없는 연도: 기본인출액만
        myRemaining = basic;
        wifeRemaining = yr >= startYear ? wifeBasic : 0;
        target = myRemaining + wifeRemaining;
      } else if (activePeriod.type === 'pct') {
        // 인출율 모드: 각자 자기 계좌에서 %만큼
        const myBal = myWithdrawIds.reduce((s, id) => s + Math.max(0, state[id].total), 0);
        const wifeIds = allAccIds.filter((id) => WIFE_BASE.has(id) || wifeExtraSet.has(id));
        const wifeBal = wifeIds.reduce((s, id) => s + Math.max(0, state[id].total), 0);
        const pctRawMy = myBal * (activePeriod.pct || 4) / 100;
        const pctRawWife = hasWife && yr >= startYear ? wifeBal * (activePeriod.pct || 4) / 100 : 0;
        if ((activePeriod.publicPensionMode || 'include') === 'include') {
          myRemaining = Math.max(0, pctRawMy - (myPublicInc - myPubTax) - housingInc);
          wifeRemaining = Math.max(0, pctRawWife - (wifePublicInc - wifePubTax));
        } else {
          myRemaining = pctRawMy;
          wifeRemaining = pctRawWife;
        }
        target = pctRawMy + pctRawWife;
      } else {
        // 고정가치/고정금액 모드 (nominal: inflFactor 미적용)
        const inflFactor = activePeriod.type === 'nominal' ? 1 : Math.pow(1 + inf, yr - todayYear);
        const totalNetTarget = (activePeriod.totalAmount || 0) * 120_000 * inflFactor;
        const wifeContribMode = activePeriod.wifeContrib || 'fixed';
        target = totalNetTarget;
        // 추정 사적소득 실효세율
        const privTotalBal = allAccIds.reduce((s, id) => s + Math.max(0, state[id].total), 0);
        const anseTotalBal = allAccIds.reduce((s, id) => s + Math.max(0, state[id].anse), 0);
        const dcTotalBal = allAccIds.reduce((s, id) => s + Math.max(0, state[id].dcPrincipal || 0), 0);
        const regularTotalBal = Math.max(0, privTotalBal - anseTotalBal - dcTotalBal);
        const _pTRnow = getPTR(myBY, yr);
        const estPrivRate = privTotalBal > 0
          ? (anseTotalBal * _pTRnow + dcTotalBal * _rTR + regularTotalBal * epTR) / privTotalBal
          : _pTRnow;
        const grossMult = estPrivRate < 1 ? 1 / (1 - estPrivRate) : 1;
        // 포함 모드: 공적연금 세후 + 주택연금 − 건강보험료 (보험료만큼 계좌에서 더 인출)
        const pubNet = (myPublicInc - myPubTax + wifePublicInc - wifePubTax) + housingInc - healthIns;
        const pubContrib = (activePeriod.publicPensionMode || 'include') === 'include' ? pubNet : 0;
        if (activePeriod.type === 'nominal') {
          // 고정금액(명목) 구간 = 세전 기준: 입력 금액을 계좌에서 그대로 인출하고 세금은 그 안에서 낸다
          //   (포함 모드면 공적연금·주택연금 세전 수령액만큼 계좌 인출을 줄임)
          const pubGross = (activePeriod.publicPensionMode || 'include') === 'include'
            ? myPublicInc + wifePublicInc + housingInc : 0;
          const privGross = Math.max(0, totalNetTarget - pubGross);
          if (hasWife && yr >= startYear) {
            const splitInfl = activePeriod.splitValType === 'pv' ? Math.pow(1 + inf, yr - todayYear) : 1;
            if (wifeContribMode === 'ratio') {
              wifeRemaining = privGross * (activePeriod.wifeRatio || 50) / 100;
              myRemaining = privGross - wifeRemaining;
            } else if (wifeContribMode === 'topup') {
              myRemaining = Math.min(privGross, (activePeriod.myAmount || 0) * 120_000 * splitInfl);
              wifeRemaining = privGross - myRemaining;
            } else {
              wifeRemaining = Math.min(privGross, (activePeriod.wifeAmount || 0) * 120_000 * splitInfl);
              myRemaining = privGross - wifeRemaining;
            }
          } else {
            myRemaining = privGross;
            wifeRemaining = 0;
          }
        } else if (activePeriod.type === 'drain' && (activePeriod.publicPensionMode || 'include') === 'include') {
          // 소진최대 + 공적연금포함: 사람별 (계좌 + 본인 공적연금) 세후 실수령을 매년 일정하게.
          //   연금 개시 전에는 계좌에서 더, 개시 후에는 연금만큼 덜 인출한다.
          const wifeT = hasWife && yr >= startYear
            ? (activePeriod.wifeAmount || 0) * 120_000 * inflFactor : 0;
          const myT = Math.max(0, totalNetTarget - wifeT);
          myRemaining = Math.max(0, myT - (myPublicInc - myPubTax) - housingInc + healthIns) * grossMult;
          wifeRemaining = Math.max(0, wifeT - (wifePublicInc - wifePubTax)) * grossMult;
          if (hasWife && yr >= startYear) { _fixedSide = 'wife'; _fixedNet = Math.max(0, wifeT - (wifePublicInc - wifePubTax)); }
        } else if (hasWife && yr >= startYear && wifeContribMode === 'ratio') {
          // 비율기여: 공적연금 차감(포함모드) 후 wifeRatio% 배우자, 나머지 본인
          const privateNetNeeded = Math.max(0, target - pubContrib);
          const pgNeeded = privateNetNeeded * grossMult;
          const wifeR = (activePeriod.wifeRatio || 50) / 100;
          wifeRemaining = pgNeeded * wifeR;
          myRemaining = pgNeeded * (1 - wifeR);
        } else {
          // 고정금액(fixed) / 부족분충당(topup): 사적 필요액을 설정대로 직접 배분
          const netPrivateNeeded = Math.max(0, totalNetTarget - pubContrib);
          let myNetNeeded: number, wifeNetNeeded: number;
          if (hasWife && yr >= startYear) {
            // 고정액 기준: splitValType 이 있으면 그것(현재가치/명목), 없으면 총인출과 같은 기준
            const splitInfl = activePeriod.splitValType === 'nominal' ? 1
              : activePeriod.splitValType === 'pv' ? Math.pow(1 + inf, yr - todayYear) : inflFactor;
            if (activePeriod.splitValType === 'nominal' && (wifeContribMode === 'topup' || wifeContribMode === 'fixed')) {
              // 배분 '명목금액' = 세전 고정: 고정한 사람은 계좌에서 정확히 그 금액만 인출(세금은 그 안에서),
              //   총 세후 목표의 나머지는 다른 사람이 세금 포함해 맡는다 (예: 배우자 세전 연 1,500만 → 분리과세 기준 이하)
              const isMy = wifeContribMode === 'topup';
              const fixedGross = Math.min(netPrivateNeeded * grossMult,
                ((isMy ? activePeriod.myAmount : activePeriod.wifeAmount) || 0) * 120_000);
              const fixedNetEst = fixedGross / grossMult;
              if (isMy) { myRemaining = fixedGross; wifeRemaining = Math.max(0, netPrivateNeeded - fixedNetEst) * grossMult; }
              else { wifeRemaining = fixedGross; myRemaining = Math.max(0, netPrivateNeeded - fixedNetEst) * grossMult; }
              _fixedSide = isMy ? 'my' : 'wife'; _fixedGross = true;
              myNetNeeded = NaN; wifeNetNeeded = NaN;
            } else if (wifeContribMode === 'topup') {
              const myNetFixed = (activePeriod.myAmount || 0) * 120_000 * splitInfl;
              myNetNeeded = Math.min(netPrivateNeeded, myNetFixed);
              wifeNetNeeded = Math.max(0, netPrivateNeeded - myNetNeeded);
              _fixedSide = 'my'; _fixedNet = myNetNeeded;
            } else {
              const wifeNetFixed = (activePeriod.wifeAmount || 0) * 120_000 * splitInfl;
              wifeNetNeeded = Math.min(netPrivateNeeded, wifeNetFixed);
              myNetNeeded = Math.max(0, netPrivateNeeded - wifeNetNeeded);
              _fixedSide = 'wife'; _fixedNet = wifeNetNeeded;
            }
          } else {
            myNetNeeded = netPrivateNeeded;
            wifeNetNeeded = 0;
          }
          if (!_fixedGross) {
            myRemaining = myNetNeeded * grossMult;
            wifeRemaining = wifeNetNeeded * grossMult;
          }
        }
      }
    }
    let totalRT = 0, totalPT = 0;

    // 퇴직소득세 연차별 감면 (1~10년차 benefit10, 11~20년차 benefit20, 21년차~ benefit30)
    const yrFromStart = yr - startYear;
    const benefit = yrFromStart < 10 ? myB10 : yrFromStart < 20 ? myB20 : myB30;
    const rTR = myRTR_base * benefit;

    // 4. 우선순위 인출: ①안세공=0 계좌 연금세(기본액) → ②안세공>0 계좌 안세공 → ③퇴직금 → ④연금세(전체소진)
    const doWithdraw = (accIds: string[], budget: number, basisCap: number) => {
      for (const id of accIds) withdrawals[yr][id] = { anseOut: 0, dcOut: 0, regularOut: 0, pensionTax: 0 };
      let rem = budget;
      const snapAnse = Object.fromEntries(accIds.map((id) => [id, state[id].anse]));
      const dcId = accIds.find((id) => DC.has(id)) || null;

      // ① 안세공=0 계좌(DC 제외): 안세공·퇴직금이 남아 있는 동안 그룹 전체에서 기본인출액 1회만
      const hasHighPri = accIds.some((id) => snapAnse[id] > 0 || (state[id].dcPrincipal || 0) > 0);
      if (hasHighPri) {
        let basicRem = basisCap;
        for (const id of accIds) {
          if (basicRem <= 0 || rem <= 0 || snapAnse[id] > 0 || DC.has(id)) continue;
          const take = Math.min(state[id].regular, basicRem, rem);
          if (take > 0) {
            const pt = take * getPTR((id.startsWith('wife_') || wifeExtraSet.has(id)) ? wifeBY : myBY, yr);
            withdrawals[yr][id].regularOut += take; withdrawals[yr][id].pensionTax! += pt;
            state[id].regular -= take; state[id].total -= take; totalPT += pt; rem -= take; basicRem -= take;
          }
        }
      }
      // ② 안세공>0 계좌: 안세공 소진
      for (const id of accIds) {
        if (rem <= 0 || snapAnse[id] <= 0) continue;
        const take = Math.min(state[id].anse, rem);
        if (take > 0) { withdrawals[yr][id].anseOut += take; state[id].anse -= take; state[id].total -= take; rem -= take; }
      }
      // ③ DC 퇴직금 인출
      if (dcId && state[dcId].dcPrincipal > 0 && rem > 0) {
        const take = Math.min(state[dcId].dcPrincipal, rem);
        withdrawals[yr][dcId].dcOut += take; state[dcId].dcPrincipal -= take; state[dcId].total -= take;
        totalRT += take * rTR; rem -= take;
      }
      // ④ 안세공·퇴직금 모두 소진 시 → 연금세에서 필요한만큼 (세율은 임계치 체크 후 결정)
      if (accIds.every((id) => state[id].anse === 0) &&
          (!dcId || state[dcId].dcPrincipal === 0) && rem > 0) {
        for (const id of accIds) {
          if (rem <= 0) break;
          const take = Math.min(state[id].regular, rem);
          if (take > 0) {
            const pt = take * getPTR((id.startsWith('wife_') || wifeExtraSet.has(id)) ? wifeBY : myBY, yr);
            withdrawals[yr][id].regularOut += take; withdrawals[yr][id].pensionTax! += pt;
            state[id].regular -= take; state[id].total -= take; totalPT += pt; rem -= take;
          }
        }
      }
      return Math.max(0, rem);
    };

    // 1500만원 개인별 임계치 체크: 초과 시 해당 사람의 전체 regularOut을 epTR로 재계산
    const applyPensionTaxThreshold = (accIds: string[]) => {
      const totalReg = accIds.reduce((a, id) => a + withdrawals[yr][id].regularOut, 0);
      if (totalReg > PENSION_THRESHOLD) {
        for (const id of accIds) {
          const newPT = withdrawals[yr][id].regularOut * epTR;
          totalPT += newPT - (withdrawals[yr][id].pensionTax || 0);
          withdrawals[yr][id].pensionTax = newPT;
        }
      }
    };

    // 2-pass 보정용 상태 스냅샷 (목표액 구간에서만 사용)
    const _snap: Record<string, AccState> = {};
    for (const id of allAccIds) _snap[id] = { ...state[id] };

    let myUnmet = doWithdraw(myWithdrawIds, myRemaining, basic);
    applyPensionTaxThreshold(myWithdrawIds);
    let wifeUnmet = doWithdraw(getActiveWifeAccIds(), wifeRemaining, wifeBasic);
    applyPensionTaxThreshold(getActiveWifeAccIds());

    // 고정금액 구간에서 세후 실수령액 = target 2차 보정 (pct 모드는 gross 직접 계산이므로 불필요)
    const _activePeriod2p = yr >= startYear ? periodsWithEnd.find((p) => yr >= p.startYear && yr <= p.derivedEndYear) : null;
    // pct·명목(세전 기준) 구간은 gross 를 직접 정하므로 세후 보정 불필요
    const _2passActive = yr >= startYear && (!_activePeriod2p || (_activePeriod2p.type !== 'pct' && _activePeriod2p.type !== 'nominal'));
    if (_2passActive) {
      const _priv1 = allAccIds.reduce((s, id) =>
        s + withdrawals[yr][id].anseOut + withdrawals[yr][id].dcOut + withdrawals[yr][id].regularOut, 0);
      const _pubContrib2p = (_activePeriod2p?.publicPensionMode || 'include') === 'include'
        ? (myPublicInc - myPubTax + wifePublicInc - wifePubTax) + housingInc - healthIns : 0;
      const _actualNet1 = _priv1 - totalRT - totalPT + _pubContrib2p;
      const _deficit = target - _actualNet1;
      // 사람별 세후(인출 − 연금소득세 − 퇴직소득세)와 한계세율
      const _sideNet = (ids: string[]) => ids.reduce((a, id) => {
        const w = withdrawals[yr][id];
        return a + w.anseOut + w.dcOut * (1 - rTR) + w.regularOut - (w.pensionTax || 0);
      }, 0);
      const _margOf = (ids: string[], by: number) => ids.some((id) => state[id].anse > 0) ? 0
        : ids.some((id) => DC.has(id) && state[id].dcPrincipal > 0) ? rTR
        : ids.reduce((a, id) => a + withdrawals[yr][id].regularOut, 0) >= PENSION_THRESHOLD ? epTR : getPTR(by, yr);
      const _fIds = _fixedSide === 'my' ? myWithdrawIds : _fixedSide === 'wife' ? getActiveWifeAccIds() : [];
      const _fixedDef = _fixedSide && !_fixedGross ? _fixedNet - _sideNet(_fIds) : 0;
      if (_fixedSide && hasWife && (Math.abs(_fixedDef) > 10000 || Math.abs(_deficit) > 10000)) {
        // 고정한 사람 → 본인 세율로 정확히 맞춤, 그다음 나머지 사람이 부족/초과분(세금 포함)을 맡음
        const isMyFixed = _fixedSide === 'my';
        const rIds = isMyFixed ? getActiveWifeAccIds() : myWithdrawIds;
        const margF = _margOf(_fIds, isMyFixed ? myBY : wifeBY);
        const margR = _margOf(rIds, isMyFixed ? wifeBY : myBY);
        const restNet1 = _sideNet(rIds);
        let fRem = isMyFixed ? myRemaining : wifeRemaining;
        let rRem = isMyFixed ? wifeRemaining : myRemaining;
        fRem = Math.max(0, fRem + _fixedDef / (1 - margF));
        for (const id of allAccIds) state[id] = { ..._snap[id] };
        for (const id of allAccIds) withdrawals[yr][id] = { anseOut: 0, dcOut: 0, regularOut: 0, pensionTax: 0 };
        totalRT = 0; totalPT = 0;
        const fUnmet = doWithdraw(_fIds, fRem, basic);
        applyPensionTaxThreshold(_fIds);
        const restNeed = target - _pubContrib2p - _sideNet(_fIds);
        rRem = Math.max(0, rRem + (restNeed - restNet1) / (1 - margR));
        let rUnmet = doWithdraw(rIds, rRem, basic);
        applyPensionTaxThreshold(rIds);
        // 세전 고정(_fixedGross): 나머지 사람 인출이 한계세율 추정과 어긋나면 비례 보정으로 몇 번 더 맞춘다
        let fUnmet2 = fUnmet;
        for (let it = 0; _fixedGross && it < 4; it++) {
          const got = _sideNet(rIds);
          const need = target - _pubContrib2p - _sideNet(_fIds);
          if (Math.abs(need - got) <= 10000 || got <= 0 || rUnmet > 0) break;
          rRem = Math.max(0, rRem + (need - got) * (rRem / got));
          for (const id of allAccIds) state[id] = { ..._snap[id] };
          for (const id of allAccIds) withdrawals[yr][id] = { anseOut: 0, dcOut: 0, regularOut: 0, pensionTax: 0 };
          totalRT = 0; totalPT = 0;
          fUnmet2 = doWithdraw(_fIds, fRem, basic);
          applyPensionTaxThreshold(_fIds);
          rUnmet = doWithdraw(rIds, rRem, basic);
          applyPensionTaxThreshold(rIds);
        }
        if (isMyFixed) { myRemaining = fRem; wifeRemaining = rRem; myUnmet = fUnmet2; wifeUnmet = rUnmet; }
        else { wifeRemaining = fRem; myRemaining = rRem; wifeUnmet = fUnmet2; myUnmet = rUnmet; }
      } else if (Math.abs(_deficit) > 10000) {
        // 패스1 직후 나의 regularOut으로 한계세율 결정 (1500만원 초과 여부 반영)
        const myRegOut1 = myWithdrawIds.reduce((a, id) => a + withdrawals[yr][id].regularOut, 0);
        const _margRate = allAccIds.some((id) => state[id].anse > 0) ? 0
          : allAccIds.some((id) => DC.has(id) && state[id].dcPrincipal > 0) ? rTR
          : myRegOut1 >= PENSION_THRESHOLD ? epTR : getPTR(myBY, yr);
        const _corrGross = _deficit / (1 - _margRate);
        // 상태 복원 후 보정된 금액으로 재인출
        for (const id of allAccIds) state[id] = { ..._snap[id] };
        for (const id of allAccIds) withdrawals[yr][id] = { anseOut: 0, dcOut: 0, regularOut: 0, pensionTax: 0 };
        totalRT = 0; totalPT = 0;
        if (_activePeriod2p && _activePeriod2p.wifeContrib === 'ratio' && hasWife) {
          // 비율 기여: 비율 유지하며 보정
          const wifeR2 = (_activePeriod2p.wifeRatio || 50) / 100;
          myRemaining = Math.max(0, myRemaining + _corrGross * (1 - wifeR2));
          wifeRemaining = Math.max(0, wifeRemaining + _corrGross * wifeR2);
        } else {
          // fixed/topup: 실제 인출 중인 쪽으로 보정
          if (myRemaining === 0 && wifeRemaining > 0) {
            wifeRemaining = Math.max(0, wifeRemaining + _corrGross);
          } else {
            myRemaining = Math.max(0, myRemaining + _corrGross);
          }
        }
        myUnmet = doWithdraw(myWithdrawIds, myRemaining, basic);
        applyPensionTaxThreshold(myWithdrawIds);
        wifeUnmet = doWithdraw(getActiveWifeAccIds(), wifeRemaining, wifeBasic);
        applyPensionTaxThreshold(getActiveWifeAccIds());
      }
    }

    // 5. 인출기록 반영: 확정한 달은 실제 인출액, 남은 달은 계획(위에서 계산한 계좌별 인출)의 비율만큼.
    //    한 계좌 안에서는 세법 순서(안세공 → 퇴직원금 → 과세분)로 빠져나간다고 보고 세금을 다시 낸다.
    const act = input.actuals?.[String(yr)];
    if (act && act.n > 0 && yr >= startYear) {
      const plan: Record<string, number> = {};
      for (const id of allAccIds) { const w = withdrawals[yr][id]; plan[id] = w.anseOut + w.dcOut + w.regularOut; }
      planned[yr] = plan;
      const restN = Math.max(0, 12 - Math.min(12, act.n));
      for (const id of allAccIds) state[id] = { ..._snap[id] };
      for (const id of allAccIds) withdrawals[yr][id] = { anseOut: 0, dcOut: 0, regularOut: 0, pensionTax: 0 };
      totalRT = 0; totalPT = 0;
      const wifeSet = new Set(getActiveWifeAccIds());
      let myU = 0, wifeU = 0;
      for (const id of allAccIds) {
        const want = Math.max(0, (act.acc[id] || 0) + plan[id] * restN / 12);
        if (want <= 0) continue;
        const st = state[id], w = withdrawals[yr][id];
        let rem = want;
        const a = Math.min(Math.max(0, st.anse), rem); w.anseOut += a; st.anse -= a; st.total -= a; rem -= a;
        const d = Math.min(Math.max(0, st.dcPrincipal || 0), rem); w.dcOut += d; st.dcPrincipal -= d; st.total -= d; rem -= d; totalRT += d * rTR;
        const g = Math.min(Math.max(0, st.regular), rem);
        if (g > 0) {
          const pt = g * getPTR((id.startsWith('wife_') || wifeExtraSet.has(id)) ? wifeBY : myBY, yr);
          w.regularOut += g; w.pensionTax = pt; st.regular -= g; st.total -= g; totalPT += pt; rem -= g;
        }
        if (rem > 1) { if (wifeSet.has(id)) wifeU += rem; else myU += rem; }
      }
      applyPensionTaxThreshold(myWithdrawIds);
      applyPensionTaxThreshold(getActiveWifeAccIds());
      myUnmet = myU; wifeUnmet = wifeU;
    }

    const totalPriv = allAccIds.reduce((s, id) =>
      s + withdrawals[yr][id].anseOut + withdrawals[yr][id].dcOut + withdrawals[yr][id].regularOut, 0);
    const npTax = myPubTax + wifePubTax;
    const _addMode = !!_activePeriod2p && _activePeriod2p.type !== 'pct'
      && (_activePeriod2p.publicPensionMode || 'include') !== 'include';
    summary[yr] = {
      myNP, wifeNP, myGP, mySP, wifeGP, wifeSP, myPublicInc, wifePublicInc, myNpTaxable, wifeNpTaxable, target,
      housingInc, healthIns, healthDep, healthDepFail,
      totalPriv, totalInc: totalPriv + myPublicInc + wifePublicInc + housingInc,
      retireTax: totalRT, pensionTax: totalPT, npTax,
      totalTax: totalRT + totalPT + npTax + healthIns,
      retireTaxRateEff: rTR,
      // 공적연금가산(고정·소진 구간): 목표는 '계좌 세후 실수령'이므로 공적연금을 빼고 비교한다.
      //   (연금까지 더해 비교하면 계좌가 바닥나도 연금만큼의 부족이 가려진다)
      shortfall: yr >= startYear && _activePeriod2p?.type === 'nominal'
        ? Math.max(0, target - totalPriv - (_addMode ? 0 : myPublicInc + wifePublicInc + housingInc))
        : yr >= startYear
        ? (_addMode
          ? Math.max(0, target - (totalPriv - totalRT - totalPT))
          : Math.max(0, target - (totalPriv + myPublicInc + wifePublicInc + housingInc - totalRT - totalPT - npTax - healthIns)))
        : Math.max(0, target - myPublicInc - wifePublicInc - housingInc - totalPriv),
      inflFactor: Math.pow(1 + inf, yr - startYear),
      myUnmet, wifeUnmet,
    };
    balances[yr] = {};
    for (const accId of allAccIds) balances[yr]![accId] = { ...state[accId] };
  }

  return { years, withdrawals, balances, summary, initState, allAccIds, startYear, wifeExtraIds, lateStart: input.lateStart, debug, planned };
}

// ─────────────────────────────────────────────────────────────────────────────
// 'XX년까지 소진' 최대 인출액 탐색
//   - type='drain'        : 총인출(만/월, 현재가치)을 최대화 — drainYear 말까지 인출 부족(unmet) 없이
//   - wifeContrib='drain' : 배우자 고정액(만/월, 현재가치)을 최대화 — wifeDrainYear 말까지 배우자 계좌 부족 없이
// 공적연금은 소진 대상이 아니다(사적 계좌 잔고만 소진). 공적연금포함 모드면 필요액에서 차감되는 기존 규칙 그대로.
// 금액이 클수록 잔고가 빨리 줄어드는 단조성을 이용해 정수(만원) 이분탐색한다.
// ─────────────────────────────────────────────────────────────────────────────
const DRAIN_TOL_WON = 10_000;      // 기간 내 누적 미충족 허용치(반올림 오차)
const DRAIN_MAX_MANWON = 1 << 20;  // 탐색 상한(만/월)

function _unmetIn(res: WithdrawalResult, from: number, to: number, who: 'my' | 'wife' | 'both'): number {
  let s = 0;
  for (const yr of res.years) {
    if (yr < from || yr > to) continue;
    const sm = res.summary[yr];
    if (!sm) continue;
    if (who !== 'wife') s += sm.myUnmet || 0;
    if (who !== 'my') s += sm.wifeUnmet || 0;
  }
  return s;
}

function _maxFeasible(ok: (v: number) => boolean): { v: number; capped: boolean; infeasible: boolean } {
  if (!ok(0)) return { v: 0, capped: false, infeasible: true };
  let lo = 0, hi = 100;
  while (hi < DRAIN_MAX_MANWON && ok(hi)) { lo = hi; hi *= 2; }
  if (hi >= DRAIN_MAX_MANWON && ok(DRAIN_MAX_MANWON)) return { v: DRAIN_MAX_MANWON, capped: true, infeasible: false };
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (ok(mid)) lo = mid; else hi = mid;
  }
  return { v: lo, capped: false, infeasible: false };
}

// 표시용: 사람별 공적연금 월액(만원, 현재가치·세후). 시뮬레이션과 같은 연기/조기 배수.
function _pubMonthly(pp: PersonPension, input: WithdrawalInput): { amt: number; from?: number } {
  const real = Math.pow(1 + input.inf, input.todayYear - input.npCurrentYear);
  let amt = 0; let from: number | undefined;
  const add = (c: PensionCfg | undefined, used: boolean, hasDelay: boolean) => {
    if (!c || !used || !((c.startYear || 0) > 0)) return;
    const d = hasDelay ? (c.delayYears || 0) : 0;
    const mult = (1 + 0.072 * d) * (1 - 0.06 * (c.earlyYears || 0));
    // np 는 과세비율만 반영(과세제외기여금은 초기 몇 해만이라 표시 월액에선 제외)
    const tr = c === pp?.np ? npTaxRatio(c) : 1;
    amt += (c.monthlyManwon || 0) * mult * real * (1 - input.npTR * tr);
    const y = (c.startYear || 0) + d;
    from = from == null ? y : Math.min(from, y);
  };
  add(pp?.np, pp?.np?.use !== false, true);
  add(pp?.gp, !!pp?.gp?.use, false);
  add(pp?.sp, !!pp?.sp?.use, true);
  return { amt: Math.round(amt), from };
}

export function simulateWithdrawalWithDrain(input: WithdrawalInput): WithdrawalResult {
  const periods = (input.periods || []).map((p) => ({ ...p }));
  const sorted = [...periods].map((p, i) => ({ p, i })).sort((a, b) => a.p.startYear - b.p.startYear);
  const endOf = new Map<number, number>();
  sorted.forEach(({ i }, k) => {
    endOf.set(i, k < sorted.length - 1 ? sorted[k + 1].p.startYear - 1 : input.maxYear);
  });
  const targets = periods
    .map((p, i) => ({ p, i }))
    .filter(({ p }) => p.type === 'drain' || (input.hasWife && p.wifeContrib === 'drain'));
  if (!targets.length) return simulateWithdrawal(input);

  const run = () => simulateWithdrawal({ ...input, periods });
  const solved = new Map<number, DrainSolved>();
  const winEnd = (y: number | undefined, i: number) => {
    const e = endOf.get(i)!;
    const v = Number(y) || 0;
    return v >= periods[i].startYear ? v : e;
  };

  // 구간 타입이 '소진 최대'면 본인·배우자 모두 소진 최대로 푼다.
  //   공적연금가산: 금액 = 계좌 인출액(일정), 공적연금은 위에 더해짐
  //   공적연금포함: 금액 = 계좌 + 본인 공적연금(사람별로 매년 일정) — simulateWithdrawal 의 drain 분기
  for (const { p } of targets) if (p.type === 'drain') {
    if (input.hasWife) { p.wifeContrib = 'drain'; p.wifeDrainYear = p.drainYear; } // 소진 연도는 본인·배우자 공통
  }
  // 초기값: 탐색 대상 총액은 크게 두고(배우자 해를 총액이 가로막지 않도록) 배우자부터 푼다.
  for (const { p } of targets) if (p.type === 'drain') p.totalAmount = DRAIN_MAX_MANWON;

  for (let round = 0; round < 2; round++) {
    for (const { p, i } of targets) {
      const s: DrainSolved = solved.get(i) || { idx: i };
      const st = p.startYear;
      if (input.hasWife && p.wifeContrib === 'drain') {
        const dw = winEnd(p.wifeDrainYear, i);
        const r = _maxFeasible((v) => { p.wifeAmount = v; return _unmetIn(run(), st, dw, 'wife') <= DRAIN_TOL_WON; });
        p.wifeAmount = r.v; s.wife = r.v;
        if (r.capped) s.capped = true;
        if (r.infeasible) s.infeasible = true;
      }
      if (p.type === 'drain') {
        const d = winEnd(p.drainYear, i);
        // 배우자 몫은 위에서 따로 풀었으므로 여기선 본인 계좌만 본다(세율 추정의 미세한 상호영향으로
        // 배우자 마지막 해에 수만원 부족이 생겨 탐색이 막히는 것을 방지).
        const r = _maxFeasible((v) => {
          p.totalAmount = v;
          return _unmetIn(run(), st, d, 'my') <= DRAIN_TOL_WON;
        });
        p.totalAmount = r.v; s.total = r.v;
        if (r.capped) s.capped = true;
        if (r.infeasible) s.infeasible = true;
      }
      solved.set(i, s);
    }
    if (targets.length === 1 && !(targets[0].p.type === 'drain' && targets[0].p.wifeContrib === 'drain')) break;
  }

  const res = run();
  const mp = _pubMonthly(input.myPension, input);
  const wp = input.hasWife ? _pubMonthly(input.wifePension, input) : { amt: 0, from: undefined };
  for (const s of solved.values()) {
    s.myPub = mp.amt; s.myPubFrom = mp.from;
    if (input.hasWife) { s.wifePub = wp.amt; s.wifePubFrom = wp.from; }
    const h = input.housing;
    if (h?.use && (h.startYear || 0) > 0 && (h.monthlyManwon || 0) > 0) { s.housing = h.monthlyManwon; s.housingFrom = h.startYear; }
  }
  res.drainSolved = [...solved.values()];
  return res;
}
