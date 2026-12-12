// 계획 — 아직 네이티브로 옮기지 않은 화면(연간계획·인출계획 등)은 웹앱을 그대로 띄운다.
//   로그인 토큰을 웹앱 저장소에 미리 넣어 다시 로그인하지 않게 한다.
import type { ComponentType } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Centered } from '@/components/ui';
import { API_BASE } from '@/lib/config';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';

// react-native-webview 의 클래스 타입이 최신 React 타입과 맞지 않아 컴포넌트 타입으로 고정
const WebView = RNWebView as unknown as ComponentType<WebViewProps>;

export default function Plan() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { token, demo } = useAuth();
  if (Platform.OS === 'web') return <Centered message="계획 화면은 앱에서 웹 화면으로 열립니다." />;
  if (!token) return <Centered loading />;
  if (demo) return <Centered message={'미리보기 모드에서는 계획 화면(웹)을 열지 않아요.\n실제 계정으로 로그인하면 연간계획·인출계획이 열립니다.'} />;
  const inject = `try{localStorage.setItem('mypm_auth_token',${JSON.stringify(token)});localStorage.setItem('mypm_autosave_v1','1');}catch(e){};true;`;
  return (
    <View style={[s.wrap, { paddingTop: insets.top, backgroundColor: t.bg }]}>
      <WebView
        source={{ uri: `${API_BASE}/?app=1` }}
        injectedJavaScriptBeforeContentLoaded={inject}
        sharedCookiesEnabled
        pullToRefreshEnabled
        allowsBackForwardNavigationGestures
        startInLoadingState
        renderLoading={() => <Centered loading />}
        style={{ backgroundColor: t.bg }}
      />
    </View>
  );
}

const s = StyleSheet.create({ wrap: { flex: 1 } });
