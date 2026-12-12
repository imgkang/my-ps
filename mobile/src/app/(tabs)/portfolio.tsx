// 포트폴리오 — 보유 종목 (서버 최신 시세 × 보유 수량), 계좌별 필터
import { useMemo, useState } from 'react';
import { Platform, RefreshControl, ScrollView, StyleSheet, Text, View, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Card, Centered } from '@/components/ui';
import { accName } from '@/lib/accounts';
import { asOf, eok, pct, won } from '@/lib/format';
import { signColor, useTheme } from '@/lib/theme';
import { usePortfolio } from '@/lib/usePortfolio';

export default function Portfolio() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const { data, error, loading, reload } = usePortfolio();
  const [acc, setAcc] = useState<string>('all');

  const rows = useMemo(() => {
    if (!data) return [];
    const prices = data.derived.data?.prices ?? {};
    return data.holdings
      .map((h) => {
        const p = prices[h.code];
        const price = p?.price ?? h.price ?? 0;
        const change = p?.change ?? h.change ?? 0;
        const entries = Object.entries(h.accounts ?? {}).filter(([id, a]) => (a.qty ?? 0) > 0 && (acc === 'all' || id === acc));
        const qty = entries.reduce((s, [, a]) => s + (a.qty ?? 0), 0);
        const cost = entries.reduce((s, [, a]) => s + (a.qty ?? 0) * (a.avgPrice ?? 0), 0);
        const prev = price - change;
        return { code: h.code, name: h.name || h.code, qty, value: qty * price, cost, price, rate: prev > 0 ? (change / prev) * 100 : 0, accs: entries.map(([id]) => id) };
      })
      .filter((r) => r.qty > 0)
      .sort((a, b) => b.value - a.value);
  }, [data, acc]);

  if (!data) return <Centered loading={loading} message={error ?? ''} action={error ? '다시 시도' : undefined} onAction={reload} />;

  const accIds = Array.from(new Set(data.holdings.flatMap((h) => Object.entries(h.accounts ?? {}).filter(([, a]) => (a.qty ?? 0) > 0).map(([id]) => id))));
  const total = rows.reduce((s, r) => s + r.value, 0);
  const cost = rows.reduce((s, r) => s + r.cost, 0);

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: insets.top + (Platform.OS === 'web' ? 72 : 8), paddingBottom: 32 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { Haptics.selectionAsync().catch(() => {}); reload(); }} tintColor={t.accent} />}
    >
      <Text style={[s.h1, { color: t.text }]}>포트폴리오</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filters}>
        {['all', ...accIds].map((id) => {
          const on = id === acc;
          return (
            <Pressable key={id} onPress={() => { Haptics.selectionAsync().catch(() => {}); setAcc(id); }}
              style={[s.filter, { backgroundColor: on ? t.accent : t.card, borderColor: on ? t.accent : t.line }]}>
              <Text style={[s.filterText, { color: on ? '#fff' : t.text }]}>{id === 'all' ? '전체' : accName(id, data.settings)}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <Card>
        <Text style={[s.label, { color: t.sub }]}>주식 평가금액 · {asOf(data.derived.pricedAt)}</Text>
        <Text style={[s.big, { color: t.text }]}>{won(total)}<Text style={[s.unit, { color: t.sub }]}> 원</Text></Text>
        <Text style={[s.sub, { color: signColor(t, total - cost) }]}>매입 대비 {total - cost >= 0 ? '+' : '−'}{eok(Math.abs(total - cost))} ({pct(cost > 0 ? ((total - cost) / cost) * 100 : null, 1)})</Text>
      </Card>

      <Card style={{ paddingVertical: 4 }}>
        {rows.length === 0 ? <Text style={[s.empty, { color: t.sub }]}>보유 종목이 없습니다</Text> : null}
        {rows.map((r, i) => (
          <View key={r.code} style={[s.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[s.name, { color: t.text }]} numberOfLines={1}>{r.name}</Text>
              <Text style={[s.meta, { color: t.sub }]}>{won(r.qty)}주 · {total > 0 ? ((r.value / total) * 100).toFixed(1) : '0'}%</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={[s.val, { color: t.text }]}>{eok(r.value)}</Text>
              <Text style={[s.meta, { color: signColor(t, r.rate) }]}>{won(r.price)}원 {pct(r.rate, 2)}</Text>
            </View>
          </View>
        ))}
      </Card>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  h1: { fontSize: 30, fontWeight: '800', letterSpacing: -0.5, marginHorizontal: 20, marginBottom: 10 },
  filters: { paddingHorizontal: 16, gap: 8, paddingBottom: 12 },
  filter: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1 },
  filterText: { fontSize: 14, fontWeight: '600' },
  label: { fontSize: 14 },
  big: { fontSize: 30, fontWeight: '800', marginTop: 6, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 17, fontWeight: '600' },
  sub: { fontSize: 14, fontWeight: '600', marginTop: 6 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13 },
  name: { fontSize: 16, fontWeight: '600' },
  meta: { fontSize: 13, marginTop: 3, fontVariant: ['tabular-nums'] },
  val: { fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  empty: { textAlign: 'center', paddingVertical: 24, fontSize: 15 },
});
