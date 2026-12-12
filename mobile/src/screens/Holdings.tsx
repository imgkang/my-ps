// 포트폴리오 › 보유 종목 — (서버 최신 시세 × 보유 수량), 계좌별 필터, 「오늘 손익 | 평가손익」 전환, 현금 줄
import { useMemo, useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, View, Pressable } from 'react-native';
import * as Haptics from 'expo-haptics';
import { CashSheet } from '@/components/CashSheet';
import { TradeSheet } from '@/components/TradeSheet';
import { Card, Centered, SectionTitle } from '@/components/ui';
import { accName } from '@/lib/accounts';
import { pfRows } from '@/lib/portfolio';
import { asOf, eok, pct, won } from '@/lib/format';
import { signColor, useTheme } from '@/lib/theme';
import { usePortfolio } from '@/lib/usePortfolio';

export default function Holdings() {
  const t = useTheme();
  const { data, error, loading, reload } = usePortfolio();
  const [acc, setAcc] = useState<string>('all');
  const [mode, setMode] = useState<'day' | 'profit'>('day'); // 오늘 손익 | 평가손익
  const [trade, setTrade] = useState<{ code: string | null } | null>(null); // 매수·매도 시트
  const [cashOpen, setCashOpen] = useState(false); // 현금 시트

  const active = useMemo(() => Object.keys(data?.derived.data?.accounts ?? {}), [data]);
  const pf = useMemo(() => {
    if (!data) return null;
    const ids = acc === 'all' ? active : [acc];
    const cash = ids.reduce((s, id) => s + (Number(data.cash[id]) || 0), 0);
    return { ...pfRows(data.holdings, data.derived.data?.prices ?? {}, ids, cash), cash };
  }, [data, acc, active]);

  if (!data || !pf) return <Centered loading={loading} message={error ?? ''} action={error ? '다시 시도' : undefined} onAction={reload} />;

  const accIds = active.filter((id) => data.holdings.some((h) => (Number(h.accounts?.[id]?.qty) || 0) > 0) || (Number(data.cash[id]) || 0) > 0);
  const { rows, stock, cost, day, total, cash } = pf;
  const prevStock = stock - day;
  const head = mode === 'day'
    ? { label: '오늘 손익', amt: day, rate: prevStock > 0 ? (day / prevStock) * 100 : null, note: '보유 수량 × 오늘 등락 (전일 종가 대비)' }
    : { label: '평가손익', amt: stock - cost, rate: cost > 0 ? ((stock - cost) / cost) * 100 : null, note: `매입액 ${eok(cost)} 대비 (평균단가 기준)` };
  const sign = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '');

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: 4, paddingBottom: 120 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { Haptics.selectionAsync().catch(() => {}); reload(); }} tintColor={t.accent} />}
    >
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
        <Text style={[s.label, { color: t.sub }]}>평가금액 (현금 포함) · {asOf(data.derived.pricedAt)}</Text>
        <Text style={[s.big, { color: t.text }]} adjustsFontSizeToFit numberOfLines={1}>{won(total)}<Text style={[s.unit, { color: t.sub }]}> 원</Text></Text>
        <Text style={[s.split, { color: t.sub }]}>주식 {eok(stock)} · 현금 {eok(cash)}</Text>
        <View style={[s.seg, { backgroundColor: t.chip }]}>
          {(['day', 'profit'] as const).map((k) => {
            const on = k === mode;
            return (
              <Pressable key={k} onPress={() => { Haptics.selectionAsync().catch(() => {}); setMode(k); }} style={[s.segBtn, on && { backgroundColor: t.card }]}>
                <Text style={[s.segText, { color: on ? t.text : t.sub }]}>{k === 'day' ? '오늘 손익' : '평가손익'}</Text>
              </Pressable>
            );
          })}
        </View>
        <Text style={[s.amt, { color: signColor(t, head.amt) }]}>
          {sign(head.amt)}{won(Math.abs(head.amt))}<Text style={s.amtUnit}>원</Text>
          {head.rate != null ? <Text style={s.amtRate}>  {head.rate > 0 ? '+' : ''}{head.rate.toFixed(2)}%</Text> : null}
        </Text>
        <Text style={[s.note, { color: t.sub }]}>{head.note}</Text>
      </Card>

      <SectionTitle right={
        <Pressable onPress={() => { Haptics.selectionAsync().catch(() => {}); setTrade({ code: null }); }} hitSlop={8} style={[s.addBtn, { backgroundColor: t.accent }]}>
          <Text style={s.addText}>＋ 매수/매도</Text>
        </Pressable>
      }>{`보유 종목 ${rows.length}`}</SectionTitle>
      <Card style={{ paddingVertical: 4 }}>
        {rows.length === 0 ? <Text style={[s.empty, { color: t.sub }]}>보유 종목이 없습니다</Text> : null}
        {rows.map((r, i) => {
          const amt = mode === 'day' ? r.day : r.profit;
          const rate = mode === 'day' ? r.changeRate : r.rate;
          return (
            <Pressable key={r.code} onPress={() => { Haptics.selectionAsync().catch(() => {}); setTrade({ code: r.code }); }}
              style={({ pressed }) => [s.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }, pressed && { opacity: 0.6 }]}>
              <View style={{ flex: 1, paddingRight: 10 }}>
                <Text style={[s.name, { color: t.text }]} numberOfLines={1}>{r.name}</Text>
                <Text style={[s.meta, { color: t.sub }]}>{won(r.qty)}주 · {won(r.price)}원 · {r.weight.toFixed(1)}%</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={[s.val, { color: t.text }]}>{eok(r.value)}</Text>
                <Text style={[s.meta, { color: amt == null ? t.sub : signColor(t, amt) }]}>
                  {amt == null ? '-' : `${sign(amt)}${eok(Math.abs(amt))}`} {rate == null ? '' : pct(rate, 2)}
                </Text>
              </View>
            </Pressable>
          );
        })}
        <Pressable onPress={() => { Haptics.selectionAsync().catch(() => {}); setCashOpen(true); }}
          style={({ pressed }) => [s.row, rows.length > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }, pressed && { opacity: 0.6 }]}>
          <View style={{ flex: 1, paddingRight: 10 }}>
            <Text style={[s.name, { color: t.text }]}>현금</Text>
            <Text style={[s.meta, { color: t.sub }]}>{total > 0 ? ((cash / total) * 100).toFixed(1) : '0'}% · 눌러서 잔액 맞추기·조정</Text>
          </View>
          <Text style={[s.val, { color: t.text }]}>{eok(cash)}</Text>
          <Text style={[s.chev, { color: t.sub }]}>›</Text>
        </Pressable>
      </Card>
      <Text style={[s.foot, { color: t.sub }]}>비중은 현금을 포함한 평가금액 대비예요. 종목을 누르면 상세 정보와 매수·매도 기록이, 현금을 누르면 계좌별 잔액과 조정이 열려요.</Text>
      <TradeSheet
        visible={!!trade}
        code={trade?.code ?? null}
        holdings={data.holdings}
        prices={data.derived.data?.prices ?? {}}
        cash={data.cash}
        trades={data.trades}
        accIds={active}
        settings={data.settings}
        onClose={() => setTrade(null)}
        onSaved={() => { reload(); }}
      />
      <CashSheet visible={cashOpen} focusAcc={acc === 'all' ? null : acc} data={data} onClose={() => setCashOpen(false)} onSaved={() => { reload(); }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  filters: { paddingHorizontal: 16, gap: 8, paddingBottom: 12 },
  filter: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1 },
  filterText: { fontSize: 14, fontWeight: '600' },
  label: { fontSize: 14 },
  big: { fontSize: 30, fontWeight: '800', marginTop: 6, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 17, fontWeight: '600' },
  split: { fontSize: 13.5, marginTop: 4, fontVariant: ['tabular-nums'] },
  seg: { flexDirection: 'row', borderRadius: 10, padding: 2, marginTop: 14 },
  segBtn: { flex: 1, borderRadius: 8, paddingVertical: 7, alignItems: 'center' },
  segText: { fontSize: 13.5, fontWeight: '700' },
  amt: { fontSize: 22, fontWeight: '800', marginTop: 12, fontVariant: ['tabular-nums'] },
  amtUnit: { fontSize: 15, fontWeight: '700' },
  amtRate: { fontSize: 16, fontWeight: '700' },
  note: { fontSize: 12.5, marginTop: 4 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13 },
  name: { fontSize: 16, fontWeight: '600' },
  meta: { fontSize: 13, marginTop: 3, fontVariant: ['tabular-nums'] },
  val: { fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  chev: { fontSize: 20, marginLeft: 8, marginTop: -2 },
  addBtn: { borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 },
  addText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  foot: { fontSize: 12.5, marginHorizontal: 20, marginTop: 4, lineHeight: 18 },
  empty: { textAlign: 'center', paddingVertical: 24, fontSize: 15 },
});
