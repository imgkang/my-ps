// 미리보기 모드 — 개발 중(Expo Go·개발 서버)에만 켜지는 샘플 데이터 화면.
//   정식 빌드(TestFlight·앱스토어)에서는 __DEV__ 가 false 라 버튼도, 샘플 응답도 모두 꺼진다.
//   숫자는 화면 확인용으로 지어낸 값이며 서버 계산식과 무관하다(계산식은 서버 전용 원칙 유지).
import type { Bundle, Derived, Holding, Me } from './api';

export const DEMO_ENABLED = __DEV__;
export const DEMO_TOKEN = '__mypm_demo__';
export const isDemo = (token: string | null | undefined) => DEMO_ENABLED && token === DEMO_TOKEN;

const H = (code: string, name: string, price: number, change: number, accounts: Holding['accounts']): Holding => ({ code, name, price, change, accounts });
const at = new Date().toISOString();

export const demoMe: Me = { id: 0, email: 'preview@example.com', name: '미리보기' };

export const demoBundle: Bundle = {
  version: 1,
  mypm: {
    appSettings: { hasWife: true, wifeTitle: '배우자' },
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
    totals: { totalValue: 312450000, totalCash: 4120000, totalPrincipal: 248000000, xirr: 0.0874 },
    accounts: {
      dc: { value: 98200000, principal: 85000000, xirr: 0.052 },
      pension1: { value: 84230000, principal: 62000000, xirr: 0.101 },
      pension2: { value: 42100000, principal: 30000000, xirr: 0.124 },
      irp: { value: 43050000, principal: 36000000, xirr: 0.081 },
      wife_pension1: { value: 44870000, principal: 35000000, xirr: 0.069 },
    },
  },
};
