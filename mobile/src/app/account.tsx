// 계정 — 로그인 계정 확인, 로그아웃, 개인정보처리방침, 계정 삭제(앱스토어 필수: 앱 안에서 탈퇴 가능해야 함)
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import * as Haptics from 'expo-haptics';
import * as WebBrowser from 'expo-web-browser';
import { Card } from '@/components/ui';
import { api, type Me } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { API_BASE } from '@/lib/config';
import { useTheme } from '@/lib/theme';

const DANGER = '#e5484d';

export default function Account() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { token, signOut } = useAuth();
  const [me, setMe] = useState<Me | null>(null);
  const [askDelete, setAskDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (token) api.me(token).then(setMe).catch(() => {});
  }, [token]);

  const logout = async () => {
    Haptics.selectionAsync().catch(() => {});
    await signOut();
  };

  const doDelete = async () => {
    if (!token) return;
    setBusy(true);
    setErr(null);
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
    try {
      await api.deleteAccount(token);
      await signOut();
      if (Platform.OS !== 'web') Alert.alert('계정 삭제 완료', '계정과 모든 데이터가 삭제되었어요.');
    } catch (e) {
      setErr(e instanceof Error ? e.message : '삭제하지 못했어요 — 잠시 후 다시 시도해 주세요');
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={{ paddingTop: Platform.OS === 'web' ? insets.top + 24 : 20, paddingBottom: insets.bottom + 32 }}>
      <View style={s.header}>
        <Text style={[s.h1, { color: t.text }]}>계정</Text>
        <Pressable onPress={() => router.back()} hitSlop={10}>
          <Text style={[s.close, { color: t.accent }]}>닫기</Text>
        </Pressable>
      </View>

      <Card>
        <Text style={[s.label, { color: t.sub }]}>로그인 계정 (Google)</Text>
        <Text style={[s.email, { color: t.text }]}>{me?.email ?? '…'}</Text>
        {me?.name ? <Text style={[s.sub, { color: t.sub }]}>{me.name}</Text> : null}
      </Card>

      <Card>
        <Row label="개인정보처리방침" onPress={() => WebBrowser.openBrowserAsync(`${API_BASE}/privacy.html`)} color={t.text} chev={t.sub} />
        <View style={[s.sep, { backgroundColor: t.line }]} />
        <Row label="로그아웃" onPress={logout} color={t.text} chev={t.sub} />
      </Card>

      <Card>
        {!askDelete ? (
          <Row label="계정 삭제" onPress={() => { setAskDelete(true); Haptics.selectionAsync().catch(() => {}); }} color={DANGER} chev={t.sub} />
        ) : (
          <View style={{ gap: 12 }}>
            <Text style={[s.dTitle, { color: DANGER }]}>계정을 삭제할까요?</Text>
            <Text style={[s.dBody, { color: t.text }]}>
              서버에 저장된 계좌·보유 종목·월별 기록·은퇴 계획·서버 백업·알림 설정이 <Text style={{ fontWeight: '700' }}>즉시 영구 삭제</Text>되고 되돌릴 수 없어요.
              {'\n'}웹(mypm.growpension.com)에서도 같은 계정이 함께 삭제돼요.
            </Text>
            <Text style={[s.dNote, { color: t.sub }]}>다시 이용하려면 관리자에게 계정 등록을 다시 요청해야 해요. 필요한 데이터는 웹의 「📤 파일로 저장」으로 먼저 받아 두세요.</Text>
            {err ? <Text style={[s.dNote, { color: DANGER }]}>{err}</Text> : null}
            <View style={s.btnRow}>
              <Pressable onPress={() => { setAskDelete(false); setErr(null); }} disabled={busy} style={({ pressed }) => [s.btn, { backgroundColor: t.chip, opacity: pressed ? 0.7 : 1 }]}>
                <Text style={[s.btnText, { color: t.text }]}>취소</Text>
              </Pressable>
              <Pressable onPress={doDelete} disabled={busy} style={({ pressed }) => [s.btn, { backgroundColor: DANGER, opacity: pressed || busy ? 0.7 : 1 }]}>
                {busy ? <ActivityIndicator color="#fff" /> : <Text style={[s.btnText, { color: '#fff' }]}>영구 삭제</Text>}
              </Pressable>
            </View>
          </View>
        )}
      </Card>
    </ScrollView>
  );
}

function Row({ label, onPress, color, chev }: { label: string; onPress: () => void; color: string; chev: string }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [s.row, { opacity: pressed ? 0.6 : 1 }]}>
      <Text style={[s.rowText, { color }]}>{label}</Text>
      <Text style={[s.chev, { color: chev }]}>›</Text>
    </Pressable>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 20, marginBottom: 14 },
  h1: { fontSize: 28, fontWeight: '800' },
  close: { fontSize: 17, fontWeight: '600' },
  label: { fontSize: 13, marginBottom: 4 },
  email: { fontSize: 17, fontWeight: '600' },
  sub: { fontSize: 14, marginTop: 2 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 6 },
  rowText: { fontSize: 17 },
  chev: { fontSize: 22 },
  sep: { height: StyleSheet.hairlineWidth, marginVertical: 8 },
  dTitle: { fontSize: 18, fontWeight: '700' },
  dBody: { fontSize: 15, lineHeight: 22 },
  dNote: { fontSize: 13, lineHeight: 19 },
  btnRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  btn: { flex: 1, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  btnText: { fontSize: 16, fontWeight: '700' },
});
