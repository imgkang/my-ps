// 로그인 토큰 보관 — 기기 보안 저장소(iOS 키체인 / Android Keystore). 웹(미리보기)은 localStorage.
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const KEY = 'mypm_auth_token';

export async function loadToken(): Promise<string | null> {
  if (Platform.OS === 'web') return globalThis.localStorage?.getItem(KEY) ?? null;
  return SecureStore.getItemAsync(KEY);
}
export async function saveToken(token: string): Promise<void> {
  if (Platform.OS === 'web') { globalThis.localStorage?.setItem(KEY, token); return; }
  await SecureStore.setItemAsync(KEY, token);
}
export async function clearToken(): Promise<void> {
  if (Platform.OS === 'web') { globalThis.localStorage?.removeItem(KEY); return; }
  await SecureStore.deleteItemAsync(KEY);
}
