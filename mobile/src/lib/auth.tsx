// 로그인 상태 — 토큰 보관·로그인·로그아웃
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { API_BASE, AUTH_CALLBACK } from './config';
import { clearToken, loadToken, saveToken } from './token';
import { DEMO_ENABLED, DEMO_TOKEN } from './demo';

WebBrowser.maybeCompleteAuthSession();

type AuthState = {
  ready: boolean;
  token: string | null;
  signIn: () => Promise<string | null>; // 실패 시 오류 메시지
  signOut: () => Promise<void>;
  signInDemo: () => void; // 미리보기 모드(개발 중에만) — 저장하지 않으므로 앱을 다시 열면 로그인 화면
  demo: boolean;
};
const Ctx = createContext<AuthState | null>(null);

function randomState(): string {
  const a = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (let i = 0; i < 32; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    loadToken().then((t) => { setToken(t); setReady(true); }).catch(() => setReady(true));
  }, []);

  const signIn = useCallback(async () => {
    // 시스템 인증 브라우저(iOS ASWebAuthenticationSession)로 서버 로그인 페이지를 열고,
    // 서버가 mypm://auth?app_token=...&state=... 로 돌려주면 토큰을 저장한다.
    const state = randomState();
    const res = await WebBrowser.openAuthSessionAsync(`${API_BASE}/api/auth/app-login?state=${state}&cb=${encodeURIComponent(AUTH_CALLBACK)}`, AUTH_CALLBACK);
    if (res.type !== 'success') return res.type === 'cancel' || res.type === 'dismiss' ? null : '로그인을 완료하지 못했어요';
    const { queryParams } = Linking.parse(res.url);
    const q = (k: string) => (typeof queryParams?.[k] === 'string' ? (queryParams[k] as string) : '');
    if (q('state') !== state) return '로그인 확인 실패 — 다시 시도해 주세요';
    if (q('error')) return q('error');
    const t = q('app_token');
    if (!t) return '로그인 정보를 받지 못했어요';
    await saveToken(t);
    setToken(t);
    return null;
  }, []);

  const signOut = useCallback(async () => {
    await clearToken();
    setToken(null);
  }, []);

  const signInDemo = useCallback(() => { if (DEMO_ENABLED) setToken(DEMO_TOKEN); }, []);
  const demo = DEMO_ENABLED && token === DEMO_TOKEN;

  const value = useMemo(() => ({ ready, token, signIn, signOut, signInDemo, demo }), [ready, token, signIn, signOut, signInDemo, demo]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth must be used inside AuthProvider');
  return v;
}
