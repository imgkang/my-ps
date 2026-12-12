// 아직 앱 화면으로 옮기지 않은 기능을 웹앱의 해당 화면만 띄워 보여 주는 임시 패널.
//   로그인 토큰을 웹 저장소에 미리 넣어 다시 로그인하지 않게 하고, 웹앱 자체 탭바·상단바는 숨긴다
//   (앱 하단 탭과 겹치지 않게). 화면을 앱으로 옮기면 해당 WebPanel 은 앱 화면으로 바뀐다.
import type { ComponentType } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { WebView as RNWebView, type WebViewProps } from 'react-native-webview';
import { Centered } from '@/components/ui';
import { API_BASE } from '@/lib/config';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';

// react-native-webview 의 클래스 타입이 최신 React 타입과 맞지 않아 컴포넌트 타입으로 고정
const WebView = RNWebView as unknown as ComponentType<WebViewProps>;

type Props = {
  path: string;   // 예: '/?app=1&tab=deposit', '/NonK.html?app=1'
  label: string;  // 안내 문구에 쓰는 화면 이름
};

export function WebPanel({ path, label }: Props) {
  const t = useTheme();
  const { token, demo } = useAuth();
  if (Platform.OS === 'web') return <Centered message={`「${label}」은(는) 앱에서 웹 화면으로 열립니다.\n(앱 화면으로 옮기는 중)`} />;
  if (!token) return <Centered loading />;
  if (demo) return <Centered message={`미리보기 모드에서는 「${label}」(웹 화면)을 열지 않아요.\n실제 계정으로 로그인하면 열립니다.`} />;
  const inject =
    `try{localStorage.setItem('mypm_auth_token',${JSON.stringify(token)});localStorage.setItem('mypm_autosave_v1','1');}catch(e){};` +
    `document.documentElement.classList.add('in-native-app');true;`;
  return (
    <View style={[s.wrap, { backgroundColor: t.bg }]}>
      <WebView
        source={{ uri: API_BASE + path }}
        injectedJavaScriptBeforeContentLoaded={inject}
        sharedCookiesEnabled
        pullToRefreshEnabled
        startInLoadingState
        renderLoading={() => <Centered loading />}
        style={{ backgroundColor: t.bg }}
      />
    </View>
  );
}

const s = StyleSheet.create({ wrap: { flex: 1 } });
