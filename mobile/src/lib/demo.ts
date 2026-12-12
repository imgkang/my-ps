// 미리보기 모드 — 개발 중(Expo Go·개발 서버)에만 켜지는 샘플 데이터 화면.
//   정식 빌드(TestFlight·앱스토어)에서는 __DEV__ 가 false 라 버튼도, 샘플 응답도 모두 꺼진다.
//   숫자는 화면 확인용으로 지어낸 값이며 서버 계산식과 무관하다(계산식은 서버 전용 원칙 유지).
import type { Bundle, DepositEdit, Derived, Holding, Me, Txn } from './api';

export const DEMO_ENABLED = __DEV__;
export const DEMO_TOKEN = '__mypm_demo__';
export const isDemo = (token: string | null | undefined) => DEMO_ENABLED && token === DEMO_TOKEN;

const H = (code: string, name: string, price: number, change: number, accounts: Holding['accounts']): Holding => ({ code, name, price, change, accounts });
const at = new Date().toISOString();

// 샘플 입출금: 계좌별 원금(아래 demoDerived 의 principal)을 2019~2026년에 나눠 넣은 것처럼 만든다
const DEMO_PRINCIPAL: Record<string, number> = { dc: 85000000, pension1: 62000000, pension2: 30000000, irp: 36000000, wife_pension1: 35000000 };
const demoTxns: Txn[] = Object.entries(DEMO_PRINCIPAL).flatMap(([accId, total]) => {
  const years = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026];
  const each = Math.round(total / years.length / 100000) * 100000;
  const out: Txn[] = years.map((y, i) => ({
    id: `${accId}_${y}`, accId, date: `${y}-0${1 + (i % 9)}-15`,
    amount: i === years.length - 1 ? total - each * (years.length - 1) : each,
    ...(accId.includes('pension') && i % 3 === 0 ? { anse: 2000000 } : {}),
  }));
  if (accId === 'irp') { out.push({ id: 'irp_w', accId, date: '2024-11-20', amount: -3000000 }); out[6].amount += 3000000; }
  return out;
});

export const demoMe: Me = { id: 0, email: 'preview@example.com', name: '미리보기' };

export const demoBundle: Bundle = {
  version: 1,
  mypm: {
    appSettings: { hasWife: true, wifeTitle: '배우자' },
    deposits: { transactions: demoTxns },
    holdings: [
      H('360750', 'TIGER 미국S&P500', 24310, 215, { pension1: { qty: 2000, avgPrice: 17500 }, irp: { qty: 800, avgPrice: 18200 } }),
      H('458730', 'TIGER 미국배당다우존스', 11870, -40, { pension1: { qty: 3000, avgPrice: 10200 } }),
      H('133690', 'TIGER 미국나스닥100', 148500, 1320, { pension2: { qty: 150, avgPrice: 110000 }, irp: { qty: 60, avgPrice: 120500 } }),
      H('069500', 'KODEX 200', 41250, -310, { wife_pension1: { qty: 900, avgPrice: 33000 } }),
      H('305080', 'TIGER 미국채10년선물', 12050, 25, { dc: { qty: 4000, avgPrice: 11800 } }),
    ],
  },
};

export const demoDerived: Derived = {
  dataVersion: 1,
  pricedAt: at,
  data: {
    computedAt: at,
    totals: { totalValue: 312450000, totalCash: 4120000, totalPrincipal: 248000000, xirr: 0.0874, fundSources: { segong: 145000000, retire: 85000000, anse: 18000000 } },
    accounts: {
      dc: { value: 98200000, principal: 85000000, xirr: 0.052, fundSources: { segong: 0, retire: 85000000, anse: 0 } },
      pension1: { value: 84230000, principal: 62000000, xirr: 0.101, fundSources: { segong: 56000000, retire: 0, anse: 6000000 } },
      pension2: { value: 42100000, principal: 30000000, xirr: 0.124, fundSources: { segong: 24000000, retire: 0, anse: 6000000 } },
      irp: { value: 43050000, principal: 36000000, xirr: 0.081, fundSources: { segong: 36000000, retire: 0, anse: 0 } },
      wife_pension1: { value: 44870000, principal: 35000000, xirr: 0.069, fundSources: { segong: 29000000, retire: 0, anse: 6000000 } },
    },
  },
};

// 미리보기: 입출금 편집을 메모리에만 반영(앱을 다시 켜면 원래대로). 합계·출처 숫자는 바뀌지 않음
export function demoEditDeposit(e: DepositEdit): { ok: true; version: number } {
  if (e.op === 'delete') {
    const i = demoTxns.findIndex((x) => x.id === e.id);
    if (i >= 0) demoTxns.splice(i, 1);
  } else if (e.op === 'add') {
    demoTxns.push({ id: `demo_${Date.now()}`, accId: e.accId, date: e.date, amount: e.amount, ...(e.anse ? { anse: e.anse } : {}) });
  } else {
    const t = demoTxns.find((x) => x.id === e.id);
    if (t) Object.assign(t, { accId: e.accId, date: e.date, amount: e.amount, anse: e.anse || undefined });
  }
  return { ok: true, version: 1 };
}
