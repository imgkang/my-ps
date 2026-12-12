import * as Linking from 'expo-linking';
// 서버 주소 — 웹앱과 같은 백엔드(집 PC, Cloudflare Tunnel)
export const API_BASE = 'https://mypm.growpension.com';
// 로그인 결과를 돌려받을 주소 — 정식 앱은 mypm://auth, Expo Go(개발)는 exp://<개발서버>/--/auth
//   (Expo Go 주소로는 서버가 소유자 계정에게만 로그인을 돌려준다: server/src/auth.ts)
export const AUTH_CALLBACK = Linking.createURL('auth');
export const IS_EXPO_GO = AUTH_CALLBACK.startsWith('exp');
