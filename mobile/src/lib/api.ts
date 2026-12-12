// 백엔드 API 클라이언트 — 앱은 서버가 계산한 결과만 받아 표시한다(계산식은 서버 전용).
import { API_BASE } from './config';
import { demoAnnual, demoBundle, demoDerived, demoDividends, demoEditCash, demoEditDeposit, demoEditPlan, demoEditWd, demoMe, demoWdCompare, demoWithdrawal, demoWdYear, demoWdCons, demoWdRec, demoRecords, isDemo } from './demo';

export class AuthError extends Error {}

// 원금의 출처(서버 계산): 세공 / 퇴직금 / 안세공
export interface FundSources { segong: number; retire: number; anse: number }
// 기간 손익(서버 계산): 이번 달·올해 — 기준 기록 → 지금 평가액, 그 사이 순입금 제외, 수익률은 Modified Dietz
export interface PeriodPnl { change: number; rate: number | null; from: string }
export interface Periods { month: PeriodPnl | null; year: PeriodPnl | null }
export interface AccountDerived { value: number; principal: number; xirr: number | null; fundSources?: FundSources; periods?: Periods }
export interface Derived {
  dataVersion: number;
  pricedAt: string | null;
  data: null | {
    accounts: Record<string, AccountDerived>;
    totals: { totalValue: number; totalCash: number; totalPrincipal: number; xirr: number | null; fundSources?: FundSources; periods?: Periods };
    computedAt: string;
    prices?: Record<string, { price?: number; change?: number }>;
  };
}
export interface Holding {
  code: string;
  name?: string;
  price?: number;
  change?: number;
  accounts?: Record<string, { qty?: number; avgPrice?: number }>;
}
export interface ExtraAccount { id: string; name: string; active?: boolean }
export interface AppSettings {
  wifeTitle?: string;
  hasWife?: boolean;
  my?: { extraAccounts?: ExtraAccount[]; wdStartedAccIds?: string[] };
  wife?: { extraAccounts?: ExtraAccount[]; wdStartedAccIds?: string[] };
}
// 입출금 기록 한 건 (amount: 입금 +, 출금 −, 원 단위)
export interface Txn {
  id?: string; accId: string; date: string; amount: number; anse?: number;
  autoFromPlan?: boolean; // 연간계획이 자동으로 넣은 기록
  transfer?: {
    role?: 'from' | 'to'; fromAccId?: string; toAccId?: string; principal?: number; total?: number;
    inherit?: { date: string; amount: number; srcId?: string }[]; // 받는 계좌가 이어받은 원래 입금기록
  };
}
// 현금 이력 한 건 — 직접 넣은 조정, 또는 입출금(txnId)·매매(tradeId)·배당(divId)이 남긴 연동 기록
export interface CashAdj { id: string; date: string; accId: string; type: 'add' | 'sub'; amount: number; note?: string; txnId?: string; tradeId?: string; divId?: string }
export const isLinkedAdj = (r: CashAdj) => !!(r.txnId || r.tradeId || r.divId);
// 매수·매도 한 건
export interface Trade { id: string; date: string; type: 'buy' | 'sell'; accId: string; code: string; name?: string; qty: number; price: number; total?: number }
export interface Bundle {
  version?: number;
  mypm?: { holdings?: Holding[]; appSettings?: AppSettings; cashAccounts?: Record<string, number>; deposits?: { transactions?: Txn[] }; trades?: Trade[]; cashAdjRecords?: CashAdj[] };
}
// 계좌기록(서버 계산): 기록별 평가액 v·원금 p·직전 대비 기간손익 profit·기간수익률 rate(%)
export interface RecRow {
  id: string; year: number; month: number; day?: number; date: string; label: string; auto: boolean;
  v: number; p: number; profit: number | null; rate: number | null; accounts: Record<string, number>;
}
export interface RecordsView { dataVersion: number; accIds: string[]; records: RecRow[]; years: RecRow[] }
// 배당기록(서버 계산): 실제 + ETF 분배금 자료로 추정한 자동 배당(auto)
// auto(예상)에는 「실제로 기록」 초안: ps 주당 배당금, shares 계좌별 기준일 수량
export interface DivEntry {
  month: number; day: number | null; code: string; name: string; amt: number; perAcc: Record<string, number>; auto: boolean; recId?: string;
  ps?: number; shares?: Record<string, number>;
}
export interface DividendView {
  dataVersion: number; year: number;
  years: { year: number; total: number }[];
  total: number; actual: number; estimated: number;
  months: { month: number; actual: number; estimated: number }[];
  entries: DivEntry[];
  byStock: { code: string; name: string; amt: number; estimated: number }[];
  byAccount: { accId: string; amt: number; estimated: number }[];
  yoc: { rate: number; principal: number } | null;
  records: DivRecordView[];
}
// 배당 기록 한 건 — 편집 화면이 그대로 채울 수 있게 원본 입력값 포함
export interface DivRecordView {
  id: string; date: string; total: number; misc: boolean;
  items: { code: string; name: string; amt: number }[];
  perShare: Record<string, number>; shares: Record<string, Record<string, number>>;
  accounts: Record<string, number>; memo: string | null; skipCash: boolean;
}
export interface Me { id: number; email: string; name?: string | null }

async function request<T>(path: string, token: string): Promise<T> {
  if (isDemo(token)) return demoResponse(path) as T; // 미리보기 모드(개발 중에만): 서버 대신 샘플 데이터
  const res = await fetch(API_BASE + path, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) throw new AuthError('로그인이 만료되었습니다');
  if (!res.ok) throw new Error(`서버 오류 (${res.status})`);
  return (await res.json()) as T;
}

function demoResponse(path: string): unknown {
  if (path === '/api/auth/me') return demoMe;
  if (path === '/api/derived') return demoDerived;
  if (path === '/api/sync') return demoBundle;
  if (path.startsWith('/api/mypm/dividends')) return demoDividends(Number(new URLSearchParams(path.split('?')[1] || '').get('year')));
  if (path === '/api/mypm/annual') return demoAnnual();
  if (path === '/api/mypm/withdrawal') return demoWithdrawal();
  if (path === '/api/mypm/wdcons') return demoWdCons();
  if (path === '/api/mypm/wdrec') return demoWdRec();
  if (path.startsWith('/api/mypm/wdyear')) return demoWdYear(Number(new URLSearchParams(path.split('?')[1] || '').get('y')));
  if (path.startsWith('/api/mypm/records')) return demoRecords(new URLSearchParams(path.split('?')[1] || '').get('acc'));
  throw new Error('미리보기 모드에서는 쓸 수 없는 기능이에요');
}

// 입출금 한 건 추가·수정·삭제 — 서버가 최신 데이터에 직접 반영(현금·거래내역 연동 포함)
export type DepositEdit =
  | { op: 'add'; accId: string; date: string; amount: number; anse?: number }
  | { op: 'update'; id: string; accId: string; date: string; amount: number; anse?: number }
  | { op: 'delete'; id: string } // 계좌이전 id 면 짝(보냄·받음)을 함께 삭제
  // 과거 기록 일괄 추가 — 매월 같은 날 넣었던 입금을 한 번에 (toCash: 계좌 현금에도 더하기)
  | { op: 'bulk'; accId: string; rows: { date: string; amount: number; anse?: number }[]; toCash?: boolean }
  // 새 계좌이전 — anse 받는 계좌 안세공, anseRemain 이전 후 보내는 계좌에 남는 안세공, total 이전 총액(원금+운용수익)
  | { op: 'transfer'; from: string; to: string; date: string; principal: number; anse?: number; anseRemain?: number; total?: number; moveHistory?: boolean; inherit?: InheritSel[] }
  // 계좌이전 편집 — 계좌·날짜·원금은 고정
  | { op: 'transferEdit'; id: string; total?: number; anse?: number; inherit?: InheritSel[] };
export interface InheritSel { srcId: string; amount: number }

// 계좌기록 한 건 추가·수정·삭제 (accounts: 계좌별 평가액, 원)
export type RecordEdit =
  | { op: 'add'; date: string; accounts: Record<string, number> }
  | { op: 'update'; id: string; date: string; accounts: Record<string, number> }
  | { op: 'delete'; id: string };

// 배당기록 한 건 — 종목(주당 × 계좌별 수량) 또는 기타(메모 + 계좌별 금액). 계좌 현금·거래내역도 서버가 함께 반영
type DivBody =
  | { stocksPerShare: Record<string, number>; stocksShares: Record<string, Record<string, number>> }
  | { misc: { memo: string; accounts: Record<string, number> }; skipCash?: boolean };
export type DividendEdit =
  | ({ op: 'add'; date: string } & DivBody)
  | ({ op: 'update'; id: string; date: string } & DivBody)
  | { op: 'delete'; id: string }
  | { op: 'confirm'; year: number; month: number; code: string }; // 예상 배당을 그대로 실제 기록으로
export interface DividendEditResult { ok: true; version: number; id: string; negative: { accId: string; cash: number }[] }

// 매수·매도 한 건 — 서버가 보유수량·평균단가·현금·거래내역을 함께 반영 (웹 거래 입력과 같은 규칙)
export type TradeEdit =
  | { op: 'add'; type: 'buy' | 'sell'; accId: string; code: string; date: string; qty: number; price: number; name?: string; newPrice?: number }
  | { op: 'delete'; id: string };
// 현금 조정 한 건 — 더하기·빼기, 또는 잔액 맞추기(실제 예수금 입력 → 차이만큼 조정 기록)
export type CashEdit =
  | { op: 'add'; accId: string; date: string; type: 'add' | 'sub'; amount: number; note?: string }
  | { op: 'update'; id: string; accId: string; date: string; type: 'add' | 'sub'; amount: number; note?: string }
  | { op: 'delete'; id: string }
  | { op: 'set'; accId: string; date: string; balance: number; note?: string };
export interface StockHit { code: string; name: string }

// ── 계획 › 연간 (서버 계산 결과, /api/mypm/annual) ──
export interface IsaTransferCfg { on?: boolean; toAccId?: string; maturity?: string; mode?: 'all' | 'keep' | 'fixed'; amt?: number; seg?: number | null }
export interface AnnualCell { ev: number | null; prin: number; anse: number; segong: number; retire: number; yearly: number | null; cum: number | null; planRem?: number }
export interface AnnualRow { id: string; name?: string; kind: 'dc' | 'isa' | 'pen' | 'group'; who: 'my' | 'wife'; cells: AnnualCell[] }
export interface AnnualTotal {
  ev: number | null; prin: number; prinInc: number | null; planRem: number; anse: number; segong: number;
  profit: number | null; rate: number | null; cumProfit: number | null; cumRate: number | null; inc: number | null;
}
export interface PlanItem {
  id: string; accId: string; color: string; frequency: 'monthly' | 'annual'; monthlyAmt: number; monthlyAnse: number;
  startYear: number; startMonth: number; startDay: number; endYear: number; endMonth: number; endDay: number;
  continueAfterWd: boolean; annualJan1: boolean; isaTransfer?: IsaTransferCfg | null;
  done: number; left: number; progress: number; cut: { ok: boolean; text: string } | null; isa: string | null; hasAutoTxns: boolean; fromWizard: boolean;
}
export interface AnnualView {
  dataVersion: number; currentYear: number; lastRecYear: number; years: number[];
  projRate: { pct: number; mode: 'input' | 'xirr'; input: number; xirr: { pct: number; years: number; from: string; ok: boolean } | null };
  planEnd: { year: number; age: number | null } | null;
  wdStartYear: number | null; myRetireYear: number | null; birthYear: number | null;
  hero: { year: number; age: number | null; ev: number; prin: number; projected: boolean; wdPrev: boolean; curYearEv: number | null } | null;
  chart: { ev: (number | null)[]; prin: number[]; rate: (number | null)[] }; // ev 원, prin 백만원, rate %
  rows: AnnualRow[]; // 셀 금액: ev 는 원, 나머지는 백만원
  totals: AnnualTotal[];
  plans: {
    list: PlanItem[]; accOrder: string[];
    retire: { who: 'my' | 'wife'; accId: string; text: string; totalDep: number }[];
    summary: { perMonth: number; perYear: number; thisYear: number; total: number; anseTot: number; dcTot: number; firstYear: number | null; endYear: number | null;
      years: number[]; byAcc: Record<string, number[]>; wdCut: number | null; cutNote: boolean }; // 금액 만원
  };
}
export interface PlanInput {
  accId: string; frequency: 'monthly' | 'annual'; monthlyAmt: number; monthlyAnse?: number; start: string; end: string;
  continueAfterWd?: boolean; annualJan1?: boolean; isaTransfer?: IsaTransferCfg | null;
}
// 적립계획 편집 — 확인이 필요하면 저장하지 않고 ask 를 돌려준다(past: 지난 입금기록 추가 / refresh: 이 계획의 기존 입금기록 / deleteRecords)
export type PlanEdit =
  | { op: 'add'; plan: PlanInput; past?: 'ask' | 'add' | 'skip' }
  | { op: 'update'; id: string; plan: PlanInput; past?: 'ask' | 'add' | 'skip'; refresh?: 'ask' | 'keep' | 'redo' }
  | { op: 'delete'; id: string; withRecords?: 'ask' | boolean }
  | { op: 'rate'; projRate?: number; projRateMode?: 'input' | 'xirr' };
export interface PlanEditResult { ok: boolean; version: number; ask?: { kind: 'past' | 'refresh' | 'deleteRecords'; count?: number; first?: string; last?: string }; added?: number }
export interface IsaPreview { B: number; baseOnly: number; X: number; seg: number; rate: number; count: number; prinThis: number }

// ── 계획 › 인출계획 (서버 계산 결과, /api/mypm/withdrawal) ──
export interface WdAccState { anse: number; dcPrincipal: number; regular: number; total: number }
export interface WdPeriod {
  startYear: number; endYear: number; type: 'fixed' | 'nominal' | 'drain' | 'pct'; totalAmount: number; myAmount: number; wifeAmount: number;
  wifeContrib: 'fixed' | 'topup' | 'ratio' | 'drain'; wifeRatio: number; pct: number; drainYear: number | null; wifeDrainYear: number | null; splitValType: 'pv' | 'nominal';
  drain: { solved: boolean; capped: boolean; infeasible: boolean; myPub: number; wifePub: number; myPubFrom?: number; wifePubFrom?: number; housing: number; housingFrom?: number } | null;
}
export interface WdAccount { id: string; name: string; color: string; who: 'my' | 'wife'; dc: boolean; init: WdAccState; joinYear: number | null }
export interface WdYearRow {
  y: number; myAge: number | null; wifeAge: number | null; on: boolean;
  w: Record<string, [number, number, number, number]>; // 원: [안세공, 퇴직소득(DC), 연금세 과세분, 연금소득세]
  bal: Record<string, number> | null;                  // 연말 잔액(원)
  balP?: Record<string, [number, number, number]> | null; // 연말 잔액 나눔(원): [안세공, 퇴직금, 연금세]
  myPub: number; wifePub: number; housing: number; priv: number; inc: number;
  retireTax: number; pensionTax: number; npTax: number; health: number; healthDep: boolean;
  target: number; shortfall: number; myUnmet: number; wifeUnmet: number; infl: number; // infl: 올해 대비 물가 배수(현재가치 환산용)
  rec?: number; plan?: Record<string, number> | null;   // 인출기록으로 확정한 달 수 · 기록 반영 전 계좌별 계획 인출(원)
}
export interface WdMetrics {
  totalWithdraw: number; totalTax: number; finalBalance: number; pvBalance: number; // 백만원
  monthlyNetManwon: number; minMonthlyNetManwon: number; effectiveTaxRate: number;
  depletedYear: number | null; depletedEarly: boolean; survivalAge: number | null; endAge: number;
  gapFrom: number | null; gapTo: number | null; myDryYear: number | null; wifeDryYear: number | null;
  tax: { avg: number; max: number; maxYear: number; firstYear: number; first: number } | null;            // 만원/월(현재가치)
  health: { avg: number; max: number; maxYear: number; firstYear: number; first: number; depN: number } | null;
}
export interface WdIncome { who: 'my' | 'wife'; k: 'np' | 'gp' | 'sp'; label: string; monthlyManwon: number; mode: 'none' | 'delay' | 'early'; years: number; modes: string[]; startYear: number }
export interface WdView {
  dataVersion: number; ready: boolean; message?: string; currentYear: number;
  hasWife: boolean; wifeTitle: string; myBirthYear: number; wifeBirthYear: number;
  settings: { returnRate: number; inflation: number; endAge: number; pensionMode: 'include' | 'add'; minStartYear: number | null; maxYear: number;
    retireAge?: number; basicWithdraw?: number; myAutoConsolidate?: boolean; wifeAutoConsolidate?: boolean };   // 인출설정 창
  periods: WdPeriod[]; incomes: WdIncome[]; housing: { monthlyManwon: number; startYear: number; startMonth: number } | null;
  metrics: WdMetrics | null; shortfall: { maxMonthly: number | null; target: number } | null;
  cons: { virtual: boolean; my: boolean; wife: boolean; myYear: number | null; wifeYear: number | null };
  isaRouting: { year: number; fromName: string; destName: string; X: number }[];
  startYear: number; accounts: WdAccount[]; rows: WdYearRow[];
  scenarios: WdScenario[];
  scenBase: { idx: number; name: string; modified: boolean } | null;   // 마지막으로 불러온/저장한 시나리오, 그 뒤 수정 여부
}
// 선택한 해의 항목별 계산식 (/api/mypm/wdyear?y=) — 키: acc:<id>, pubMy, pubWife, housing, retireTax, pensionTax, npTax, health, tax, total, net, pv
export interface WdFx { title: string; lines: string[] }
export interface WdYearFx { y: number; items: Record<string, WdFx> }
// 계좌 통합(가상) 화면 (/api/mypm/wdcons) — 금액은 원, 기준연도 말 예상
export interface WdConsAcc { id: string; name: string; dc: boolean; total: number; anse: number; dcRaw: number }
export interface WdConsPerson { who: 'my' | 'wife'; baseYear: number; accounts: WdConsAcc[]; auto: { pp1Ids: string[]; pp2Ids: string[] } | null; dcEarnedManwon: number }
export interface WdConsView {
  ready: boolean; message?: string; startYear: number; hasWife: boolean; wifeTitle: string; people: WdConsPerson[];
  applied: { myPP1Anse: number; wifePP1Anse: number } | null; autoOn: { my: boolean; wife: boolean }; realAvailable: boolean;
}
// 인출계획 시나리오 (웹과 같은 목록 — 번들 mypm.wdScenarios)
export interface WdScenario { idx: number; name: string; savedAt: string; startYear: number | null; returnRate: number | null; monthlyNet: number | null; survivalAge: number | null; hasPlan: boolean }
export interface WdCmpRun {
  m: { monthlyNetManwon: number; minMonthlyNetManwon: number; pvBalance: number; finalBalance: number; effectiveTaxRate: number; depletedYear: number | null; survivalAge: number | null };
  endAge: number; rate: number; hasDrain: boolean;
}
export interface WdCmpResult extends WdCmpRun {
  hasPlan: boolean; years: number[];
  net: number[]; tax: number[]; hlt: number[]; bal: number[];   // 오늘 돈 가치: 세후 월(만원) · 세금 월(만원) · 건보료 월(만원) · 잔액(억)
  netPV: number; netNom: number; taxPV: number; taxNom: number; minYr: number | null; minM: number;
  inputs: [string, string][];
}
export interface WdCmpItem { key: string; name: string; r: WdCmpResult | null; stress: Record<string, WdCmpRun | null> | null }
export type WdPeriodInput = Pick<WdPeriod, 'startYear' | 'type' | 'totalAmount' | 'myAmount' | 'wifeAmount' | 'wifeContrib' | 'wifeRatio' | 'pct' | 'drainYear' | 'wifeDrainYear' | 'splitValType'>;
export type WdEdit =
  | { op: 'settings'; returnRate?: number; inflation?: number; endAge?: number; pensionMode?: 'include' | 'add';
      retireAge?: number; basicWithdraw?: number; myAutoConsolidate?: boolean; wifeAutoConsolidate?: boolean }
  | { op: 'consApply'; my?: { pp1Ids: string[]; pp1AnseMv: number }; wife?: { pp1Ids: string[]; pp1AnseMv: number } }
  | { op: 'consClear' }
  | { op: 'dcEarned'; who: 'my' | 'wife'; manwon: number }
  | { op: 'periods'; periods: WdPeriodInput[] }
  | { op: 'income'; who: 'my' | 'wife'; k: string; monthlyManwon?: number; mode?: string; years?: number }
  | { op: 'housing'; monthlyManwon: number }
  | { op: 'scenSave'; name?: string; overIdx?: number; overName?: string }
  | { op: 'scenLoad' | 'scenDelete'; idx: number; name: string }
  | { op: 'scenRename'; idx: number; name: string; newName: string }
  | { op: 'scenMove'; idx: number; name: string; dir: -1 | 1 }
  | { op: 'recConfirm'; ym: string; acc: Record<string, number> }   // 인출기록: 그달 실제 인출액(만원) 확정
  | { op: 'recDelete'; ym: string }
  | { op: 'recDay'; day: number };

// 인출기록 (서버 compute/wdrec.ts) — 금액은 모두 원
export interface WdRecAcc { id: string; name: string; color: string; who: 'my' | 'wife' }
export interface WdRecMonth {
  m: number; ym: string; date: string; status: 'done' | 'due' | 'future';
  plan: Record<string, number>; planTotal: number; act: Record<string, number> | null; actTotal: number; at: string | null;
}
export interface WdRecYear { y: number; myAge: number | null; planYear: number; actYear: number; planDone: number; done: number; months: WdRecMonth[] }
export interface WdRecView {
  ready: boolean; message?: string; today: string; day: number; startYear: number; currentYear: number;
  accounts: WdRecAcc[]; years: WdRecYear[];
  total: { act: number; planDone: number; months: number; firstYm: string | null };
  due: string[]; next: { ym: string; date: string; plan: Record<string, number>; planTotal: number } | null;
}

async function post<T>(path: string, token: string, body: unknown): Promise<T> {
  const res = await fetch(API_BASE + path, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (res.status === 401) throw new AuthError('로그인이 만료되었습니다');
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j?.error || `서버 오류 (${res.status})`);
  return j as T;
}

export const api = {
  editRecord: (t: string, e: RecordEdit) =>
    isDemo(t) ? Promise.resolve({ ok: true as const, version: 1 }) : post<{ ok: true; version: number }>('/api/mypm/records', t, e),
  editDividend: (t: string, e: DividendEdit) =>
    isDemo(t) ? Promise.resolve<DividendEditResult>({ ok: true, version: 1, id: 'demo', negative: [] }) : post<DividendEditResult>('/api/mypm/dividends', t, e),
  editTrade: (t: string, e: TradeEdit) =>
    isDemo(t) ? Promise.resolve({ ok: true as const, version: 1, id: 'demo' }) : post<{ ok: true; version: number; id: string }>('/api/mypm/trades', t, e),
  editCash: (t: string, e: CashEdit) =>
    isDemo(t) ? Promise.resolve(demoEditCash(e)) : post<{ ok: true; version: number; id: string; cash: number }>('/api/mypm/cash', t, e),
  // 종목 검색·시세 — 서버 시세 중계(/api/price)로 네이버 자동완성·기본정보 조회
  searchStock: async (t: string, q: string): Promise<StockHit[]> => {
    if (isDemo(t)) return [{ code: '069500', name: 'KODEX 200' }, { code: '133690', name: 'TIGER 미국나스닥100' }].filter((x) => x.name.includes(q) || x.code.startsWith(q));
    const d = await request<{ items?: [string, string][] }>('/api/price?url=' + encodeURIComponent(`https://ac.stock.naver.com/ac?q=${encodeURIComponent(q)}&target=stock,index,etf`), t);
    return (d.items ?? []).filter((it) => /^[0-9A-Z]{6}$/.test(String(it[1]))).slice(0, 8).map(([name, code]) => ({ code: String(code), name: String(name) }));
  },
  stockInfo: async (t: string, code: string): Promise<{ name: string; price: number } | null> => {
    if (isDemo(t)) return { name: code === '069500' ? 'KODEX 200' : code, price: 41250 };
    const d = await request<{ stockName?: string; closePrice?: string }>('/api/price?url=' + encodeURIComponent(`https://m.stock.naver.com/api/stock/${code}/basic`), t);
    const price = parseFloat(String(d.closePrice || '').replace(/,/g, ''));
    return price ? { name: d.stockName || code, price } : null;
  },
  editDeposit: (t: string, e: DepositEdit) =>
    isDemo(t) ? Promise.resolve(demoEditDeposit(e)) : post<{ ok: true; version: number }>('/api/mypm/deposits', t, e),
  annual: (t: string) => request<AnnualView>('/api/mypm/annual', t),
  editPlan: (t: string, e: PlanEdit) => (isDemo(t) ? Promise.resolve(demoEditPlan(e)) : post<PlanEditResult>('/api/mypm/plan', t, e)),
  isaPreview: (t: string, plan: PlanInput & { id?: string }, isaTransfer: IsaTransferCfg) =>
    isDemo(t) ? Promise.resolve<IsaPreview>({ B: 150000000, baseOnly: 90000000, X: 150000000, seg: 3000000, rate: 6, count: 24, prinThis: 2400 })
      : post<IsaPreview>('/api/mypm/annual/isa-preview', t, { plan, isaTransfer }),
  withdrawal: (t: string) => request<WdView>('/api/mypm/withdrawal', t),
  wdCons: (t: string) => request<WdConsView>('/api/mypm/wdcons', t),
  wdRec: (t: string) => request<WdRecView>('/api/mypm/wdrec', t),
  wdYear: (t: string, y: number) => request<WdYearFx>(`/api/mypm/wdyear?y=${y}`, t),
  wdCompare: (t: string, keys: string[], endAge?: number | null) =>
    (isDemo(t) ? Promise.resolve(demoWdCompare(keys, endAge)) : post<{ items: WdCmpItem[] }>('/api/mypm/wdcompare', t, { keys, endAge: endAge ?? null })),
  editWd: (t: string, e: WdEdit) => (isDemo(t) ? Promise.resolve(demoEditWd(e)) : post<{ ok: true; version: number }>('/api/mypm/wdplan', t, e)),
  me: (t: string) => request<Me>('/api/auth/me', t),
  derived: (t: string) => request<Derived>('/api/derived', t),
  bundle: (t: string) => request<Bundle>('/api/sync', t),
  dividends: (t: string, year: number) => request<DividendView>(`/api/mypm/dividends?year=${year}`, t),
  records: (t: string, acc?: string | null) => request<RecordsView>('/api/mypm/records' + (acc ? `?acc=${encodeURIComponent(acc)}` : ''), t),
  // 계정 삭제 — 서버의 계정과 모든 데이터를 영구 삭제
  deleteAccount: async (t: string): Promise<void> => {
    if (isDemo(t)) return; // 미리보기: 서버에 아무것도 보내지 않음
    const res = await fetch(API_BASE + '/api/auth/delete-account', {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: 'DELETE' }),
    });
    if (res.status === 401) throw new AuthError('로그인이 만료되었습니다');
    if (res.status === 403) throw new Error('관리자(소유자) 계정은 앱에서 삭제할 수 없어요');
    if (!res.ok) throw new Error(`서버 오류 (${res.status})`);
  },
};
