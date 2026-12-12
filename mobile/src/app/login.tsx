// 로그인 화면 — 구글 계정으로 로그인 (웹앱과 같은 계정·데이터)
import { useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import * as WebBrowser from 'expo-web-browser';
import { API_BASE, IS_EXPO_GO } from '@/lib/config';
import { DEMO_ENABLED } from '@/lib/demo';
import { useAuth } from '@/lib/auth';
import { useTheme } from '@/lib/theme';

export default function Login() {
  const t = useTheme();
  const { signIn, signInDemo } = useAuth();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const onPress = async () => {
    setBusy(true);
    setErr(null);
    Haptics.selectionAsync().catch(() => {});
    try {
      const e = await signIn();
      if (e) setErr(e);
    } catch {
      setErr('네트워크 오류 — 잠시 후 다시 시도해 주세요');
    } finally {
      setBusy(false);
    }
  };

  return (
    <SafeAreaView style={[s.wrap, { backgroundColor: t.bg }]}>
      <View style={s.hero}>
        <Image source={require('../../assets/sprout.png')} style={s.logo} accessibilityLabel="MyPM 새싹" />
        <Text style={[s.title, { color: t.text }]}>MyPM</Text>
        <Text style={[s.sub, { color: t.sub }]}>연금 계좌를 한눈에, 은퇴까지 차근차근</Text>
      </View>
      <View style={s.bottom}>
        <Pressable
          onPress={onPress}
          disabled={busy}
          style={({ pressed }) => [s.btn, { backgroundColor: t.card, borderColor: t.line, opacity: pressed || busy ? 0.7 : 1 }]}
        >
          {busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.btnText, { color: t.text }]}>Google 계정으로 로그인</Text>}
        </Pressable>
        {DEMO_ENABLED ? (
          <Pressable onPress={signInDemo} style={({ pressed }) => [s.demoBtn, { borderColor: t.accent, opacity: pressed ? 0.7 : 1 }]}>
            <Text style={[s.demoText, { color: t.accent }]}>샘플 데이터로 둘러보기 (개발용)</Text>
          </Pressable>
        ) : null}
        {IS_EXPO_GO ? <Text style={[s.note, { color: t.sub }]}>Expo Go(개발)에서는 소유자 계정만 로그인할 수 있어요.</Text> : null}
        <Text style={[s.err, { color: t.up }]}>{err ?? ''}</Text>
        <Text style={[s.note, { color: t.sub }]}>웹(mypm.growpension.com)과 같은 계정·데이터를 사용합니다.</Text>
        <Text style={[s.link, { color: t.sub }]} onPress={() => WebBrowser.openBrowserAsync(`${API_BASE}/privacy.html`)}>개인정보처리방침</Text>
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  wrap: { flex: 1, justifyContent: 'space-between' },
  hero: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  logo: { width: 96, height: 96, marginBottom: 4 },
  title: { fontSize: 34, fontWeight: '800', letterSpacing: -0.5 },
  sub: { fontSize: 16 },
  bottom: { paddingHorizontal: 24, paddingBottom: 24, gap: 10 },
  btn: { height: 54, borderRadius: 14, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontSize: 17, fontWeight: '600' },
  demoBtn: { height: 48, borderRadius: 14, borderWidth: 1.5, borderStyle: 'dashed', alignItems: 'center', justifyContent: 'center' },
  demoText: { fontSize: 16, fontWeight: '600' },
  err: { fontSize: 14, textAlign: 'center', minHeight: 20 },
  note: { fontSize: 13, textAlign: 'center' },
  link: { fontSize: 13, textAlign: 'center', textDecorationLine: 'underline', paddingVertical: 4 },
});
