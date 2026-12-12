// 서버에서 계산 결과(derived) + 보유 구성(bundle) 을 받아 화면용으로 묶는다.
import { createContext, createElement, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { api, AuthError, type AppSettings, type Bundle, type CashAdj, type Derived, type Holding, type Trade, type Txn } from './api';
import { useAuth } from './auth';

export interface PortfolioData {
  derived: Derived;
  holdings: Holding[];
  settings: AppSettings;
  txns: Txn[];
  trades: Trade[];
  cash: Record<string, number>; // 계좌별 현금(예수금)
  cashAdj: CashAdj[];           // 현금 이력(직접 조정 + 입출금·매매·배당 연동)
}

function mypmSlice(b: Bundle): NonNullable<Bundle['mypm']> {
  // v8+ 통합 번들은 mypm 섹션, 구형은 최상위가 곧 MyPM 데이터
  return (b && b.mypm) || ((b as unknown) as NonNullable<Bundle['mypm']>) || {};
}

type PortfolioState = { data: PortfolioData | null; error: string | null; loading: boolean; reload: () => Promise<void> };
const Ctx = createContext<PortfolioState | null>(null);

// 탭들이 같은 데이터를 공유(한 번만 받아옴)
export function PortfolioProvider({ children }: { children: ReactNode }) {
  const { token, signOut } = useAuth();
  const [data, setData] = useState<PortfolioData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setError(null);
    try {
      const [derived, bundle] = await Promise.all([api.derived(token), api.bundle(token)]);
      const m = mypmSlice(bundle);
      setData({ derived, holdings: m.holdings ?? [], settings: m.appSettings ?? {}, txns: m.deposits?.transactions ?? [], trades: m.trades ?? [], cash: m.cashAccounts ?? {}, cashAdj: m.cashAdjRecords ?? [] });
    } catch (e) {
      if (e instanceof AuthError) { await signOut(); return; }
      setError(e instanceof Error ? e.message : '불러오기 실패');
    } finally {
      setLoading(false);
    }
  }, [token, signOut]);

  useEffect(() => { load(); }, [load]);
  return createElement(Ctx.Provider, { value: { data, error, loading, reload: load } }, children);
}

export function usePortfolio(): PortfolioState {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePortfolio must be used inside PortfolioProvider');
  return v;
}
