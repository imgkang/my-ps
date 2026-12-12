// 홈 — 총 평가금액·수익·XIRR, 계좌별 요약 (서버 계산 결과 표시)
import { Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { useAuth } from '@/lib/auth';
import { Card, Centered, Chip, SectionTitle } from '@/components/ui';
import { ACC_ORDER, accName, isWifeAcc } from '@/lib/accounts';
import { asOf, eok, pct, signedEok, won } from '@/lib/format';
import { signColor, useTheme } from '@/lib/theme';
import { usePortfolio } from '@/lib/usePortfolio';

export default function Home() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
    const { data, error, loading, reload } = usePortfolio();

  const refresh = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    await reload();
  };
  const { demo } = useAuth();
  const openAccount = () => router.push('/account');

  if (!data) return <Centered loading={loading} message={error ?? (loading ? '' : '데이터가 없습니다')} action={error ? '다시 시도' : undefined} onAction={reload} link="계정 관리" onLink={openAccount} />;
  const d = data.derived.data;
  if (!d) return <Centered message={'아직 서버에 저장된 데이터가 없어요.\n웹에서 계좌를 먼저 등록해 주세요.'} action="새로고침" onAction={reload} link="계정 관리" onLink={openAccount} />;

  const { totalValue, totalPrincipal, xirr, totalCash } = d.totals;
  const profit = totalValue - totalPrincipal;
  const profitRate = totalPrincipal > 0 ? (profit / totalPrincipal) * 100 : null;
  const ids = Object.keys(d.accounts).sort((a, b) => {
    const ia = ACC_ORDER.indexOf(a), ib = ACC_ORDER.indexOf(b);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });
  const groups = [
    { title: '나', ids: ids.filter((id) => !isWifeAcc(id, data.settings)) },
    { title: data.settings.wifeTitle || '배우자', ids: ids.filter((id) => isWifeAcc(id, data.settings)) },
  ].filter((g) => g.ids.length);

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: insets.top + (Platform.OS === 'web' ? 72 : 8), paddingBottom: 32 }}
      contentInsetAdjustmentBehavior="automatic"
      refreshControl={<RefreshControl refreshing={loading} onRefresh={refresh} tintColor={t.accent} />}
    >
      <View style={s.header}>
        <Text style={[s.h1, { color: t.text }]}>내 연금</Text>
        <Pressable onPress={openAccount} hitSlop={10}>
          <Text style={[s.headerBtn, { color: t.sub }]}>계정</Text>
        </Pressable>
      </View>
      {demo ? (
        <View style={[s.demoBar, { backgroundColor: t.accentSoft }]}>
          <Text style={[s.demoBarText, { color: t.accent }]}>미리보기 모드 · 샘플 데이터 (서버에 접속하지 않음)</Text>
        </View>
      ) : null}

      <Card>
        <Text style={[s.label, { color: t.sub }]}>총 평가금액 · {asOf(data.derived.pricedAt || d.computedAt)}</Text>
        <Text style={[s.big, { color: t.text }]} adjustsFontSizeToFit numberOfLines={1}>
          {won(totalValue)}<Text style={[s.unit, { color: t.sub }]}> 원</Text>
        </Text>
        <View style={s.chips}>
          <Chip label={`원금 ${eok(totalPrincipal)}`} />
          <View style={[s.profitChip, { backgroundColor: t.chip }]}>
            <Text style={[s.profitText, { color: signColor(t, profit) }]}>수익 {signedEok(profit)} ({pct(profitRate, 1)})</Text>
          </View>
        </View>
        <View style={[s.row, { borderTopColor: t.line }]}>
          <Metric label="연환산 수익률(XIRR)" value={xirr == null ? '-' : pct(xirr * 100, 2)} color={xirr == null ? t.text : signColor(t, xirr)} />
          <Metric label="현금" value={eok(totalCash)} color={t.text} />
        </View>
      </Card>

      {groups.map((g) => (
        <View key={g.title}>
          <SectionTitle>{g.title}</SectionTitle>
          <Card style={{ paddingVertical: 4 }}>
            {g.ids.map((id, i) => {
              const a = d.accounts[id];
              const p = a.value - a.principal;
              return (
                <View key={id} style={[s.accRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.accName, { color: t.text }]}>{accName(id, data.settings)}</Text>
                    <Text style={[s.accSub, { color: t.sub }]}>원금 {eok(a.principal)}{a.xirr != null ? ` · XIRR ${pct(a.xirr * 100, 1)}` : ''}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[s.accVal, { color: t.text }]}>{eok(a.value)}</Text>
                    <Text style={[s.accSub, { color: signColor(t, p) }]}>{signedEok(p)}</Text>
                  </View>
                </View>
              );
            })}
          </Card>
        </View>
      ))}
    </ScrollView>
  );
}

function Metric({ label, value, color }: { label: string; value: string; color: string }) {
  const t = useTheme();
  return (
    <View style={{ flex: 1 }}>
      <Text style={[s.mLabel, { color: t.sub }]}>{label}</Text>
      <Text style={[s.mVal, { color }]}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 20, marginBottom: 12 },
  h1: { fontSize: 30, fontWeight: '800', letterSpacing: -0.5 },
  headerBtn: { fontSize: 15 },
  demoBar: { marginHorizontal: 16, marginBottom: 10, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12 },
  demoBarText: { fontSize: 13, fontWeight: '600', textAlign: 'center' },
  label: { fontSize: 14 },
  big: { fontSize: 34, fontWeight: '800', marginTop: 6, letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 18, fontWeight: '600' },
  chips: { flexDirection: 'row', gap: 8, marginTop: 12, flexWrap: 'wrap' },
  profitChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  profitText: { fontSize: 13, fontWeight: '700' },
  row: { flexDirection: 'row', marginTop: 16, paddingTop: 14, borderTopWidth: StyleSheet.hairlineWidth },
  mLabel: { fontSize: 13 },
  mVal: { fontSize: 18, fontWeight: '700', marginTop: 4, fontVariant: ['tabular-nums'] },
  accRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 14 },
  accName: { fontSize: 16, fontWeight: '600' },
  accSub: { fontSize: 13, marginTop: 3, fontVariant: ['tabular-nums'] },
  accVal: { fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
