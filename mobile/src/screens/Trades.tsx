// 포트폴리오 › 거래내역 — 웹 「📊 거래내역」을 앱식으로: 계좌·종목 필터, 매수·매도 합계, 월별 목록, 눌러서 삭제
//   삭제는 서버 /api/mypm/trades (op:'delete') — 보유 수량·계좌 현금이 거래 전으로 돌아감
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Card, Centered } from '@/components/ui';
import { accName } from '@/lib/accounts';
import { Alert } from '@/lib/alert';
import { api, AuthError, type Trade } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { eok, won } from '@/lib/format';
import { useTheme } from '@/lib/theme';
import { usePortfolio } from '@/lib/usePortfolio';

const SHOW = 60;

export default function Trades() {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const { data, error, loading, reload } = usePortfolio();
  const [acc, setAcc] = useState('all');
  const [code, setCode] = useState('all');
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);

  const active = useMemo(() => new Set(Object.keys(data?.derived.data?.accounts ?? {})), [data]);
  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of data?.trades ?? []) if (r.name) m.set(r.code, r.name);
    for (const h of data?.holdings ?? []) if (h.name) m.set(h.code, h.name);
    return (c: string) => m.get(c) || c;
  }, [data]);

  const base = useMemo(() => (data?.trades ?? []).filter((r) => active.has(r.accId)), [data, active]);
  const accIds = useMemo(() => [...active].filter((id) => base.some((r) => r.accId === id)), [active, base]);
  // 종목 칩: 거래가 많은 순
  const codes = useMemo(() => {
    const cnt = new Map<string, number>();
    for (const r of base) if (acc === 'all' || r.accId === acc) cnt.set(r.code, (cnt.get(r.code) ?? 0) + 1);
    return [...cnt.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c);
  }, [base, acc]);
  const rows = useMemo(() => base
    .filter((r) => (acc === 'all' || r.accId === acc) && (code === 'all' || r.code === code))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : String(b.id).localeCompare(String(a.id)))), [base, acc, code]);

  if (!data) return <Centered loading={loading} message={error ?? ''} action={error ? '다시 시도' : undefined} onAction={reload} />;

  const amt = (r: Trade) => Number(r.total) || r.qty * r.price;
  const buys = rows.filter((r) => r.type === 'buy'), sells = rows.filter((r) => r.type === 'sell');
  const buyT = buys.reduce((s, r) => s + amt(r), 0), sellT = sells.reduce((s, r) => s + amt(r), 0);

  // 월별로 묶기
  const shown = more ? rows : rows.slice(0, SHOW);
  const groups: { ym: string; items: Trade[] }[] = [];
  for (const r of shown) {
    const ym = r.date.slice(0, 7);
    if (groups[groups.length - 1]?.ym !== ym) groups.push({ ym, items: [] });
    groups[groups.length - 1].items.push(r);
  }

  const remove = (r: Trade) => {
    if (!token || busy) return;
    Haptics.selectionAsync().catch(() => {});
    const what = `${r.date} · ${accName(r.accId, data.settings)}\n${nameOf(r.code)} ${r.type === 'buy' ? '매수' : '매도'} ${won(r.qty)}주 × ${won(r.price)}원`;
    Alert.alert('이 거래를 삭제할까요?', `${what}\n\n보유 수량과 계좌 현금이 거래 전으로 돌아가요.`, [
      { text: '취소', style: 'cancel' },
      {
        text: '삭제', style: 'destructive', onPress: async () => {
          setBusy(true);
          try {
            await api.editTrade(token, { op: 'delete', id: r.id });
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
            reload();
          } catch (e) {
            if (e instanceof AuthError) { await signOut(); return; }
            Alert.alert('삭제하지 못했어요', e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요');
          } finally { setBusy(false); }
        },
      },
    ]);
  };

  const chip = (key: string, label: string, on: boolean, onPress: () => void) => (
    <Pressable key={key} onPress={() => { Haptics.selectionAsync().catch(() => {}); onPress(); }}
      style={[s.filter, { backgroundColor: on ? t.accent : t.card, borderColor: on ? t.accent : t.line }]}>
      <Text style={[s.filterText, { color: on ? '#fff' : t.text }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: 4, paddingBottom: 120 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { Haptics.selectionAsync().catch(() => {}); reload(); }} tintColor={t.accent} />}
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filters}>
        {chip('all', '전체 계좌', acc === 'all', () => { setAcc('all'); setCode('all'); })}
        {accIds.map((id) => chip(id, accName(id, data.settings), acc === id, () => { setAcc(id); setCode('all'); }))}
      </ScrollView>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filters}>
        {chip('all', '전체 종목', code === 'all', () => setCode('all'))}
        {codes.map((c) => chip(c, nameOf(c), code === c, () => setCode(c)))}
      </ScrollView>

      <Card>
        <View style={s.sumRow}>
          <View style={{ flex: 1 }}>
            <Text style={[s.sumK, { color: t.sub }]}>매수 {buys.length}건</Text>
            <Text style={[s.sumV, { color: t.up }]}>{eok(buyT)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[s.sumK, { color: t.sub }]}>매도 {sells.length}건</Text>
            <Text style={[s.sumV, { color: t.down }]}>{eok(sellT)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[s.sumK, { color: t.sub }]}>순매수</Text>
            <Text style={[s.sumV, { color: t.text }]}>{buyT - sellT < 0 ? '−' : ''}{eok(Math.abs(buyT - sellT))}</Text>
          </View>
        </View>
      </Card>

      {rows.length === 0 ? <Text style={[s.empty, { color: t.sub }]}>거래내역이 없습니다</Text> : null}
      {groups.map((g) => (
        <View key={g.ym}>
          <Text style={[s.month, { color: t.sub }]}>{Number(g.ym.slice(0, 4))}년 {Number(g.ym.slice(5, 7))}월</Text>
          <Card style={{ paddingVertical: 2 }}>
            {g.items.map((r, i) => (
              <Pressable key={r.id} onPress={() => remove(r)} style={({ pressed }) => [s.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }, pressed && { opacity: 0.6 }]}>
                <Text style={[s.tag, { backgroundColor: r.type === 'buy' ? t.up : t.down }]}>{r.type === 'buy' ? '매수' : '매도'}</Text>
                <View style={{ flex: 1, paddingRight: 8 }}>
                  <Text style={[s.name, { color: t.text }]} numberOfLines={1}>{nameOf(r.code)}</Text>
                  <Text style={[s.meta, { color: t.sub }]} numberOfLines={1}>{Number(r.date.slice(8, 10))}일 · {accName(r.accId, data.settings)}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={[s.val, { color: t.text }]}>{won(amt(r))}원</Text>
                  <Text style={[s.meta, { color: t.sub }]}>{won(r.qty)}주 × {won(r.price)}</Text>
                </View>
              </Pressable>
            ))}
          </Card>
        </View>
      ))}
      {rows.length > SHOW ? (
        <Pressable onPress={() => setMore((v) => !v)} style={s.moreBtn} hitSlop={8}>
          <Text style={[s.moreText, { color: t.accent }]}>{more ? '접기' : `${rows.length - SHOW}건 더 보기`}</Text>
        </Pressable>
      ) : null}
      <Text style={[s.foot, { color: t.sub }]}>거래를 누르면 삭제할 수 있어요. 새 거래는 「보유 종목」에서 종목을 눌러 기록해요.</Text>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  filters: { paddingHorizontal: 16, gap: 8, paddingBottom: 10 },
  filter: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, maxWidth: 200 },
  filterText: { fontSize: 14, fontWeight: '600' },
  sumRow: { flexDirection: 'row' },
  sumK: { fontSize: 13 },
  sumV: { fontSize: 18, fontWeight: '800', marginTop: 4, fontVariant: ['tabular-nums'] },
  month: { fontSize: 13.5, fontWeight: '700', marginHorizontal: 22, marginTop: 14, marginBottom: 6 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  tag: { color: '#fff', fontSize: 11.5, fontWeight: '800', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden' },
  name: { fontSize: 15.5, fontWeight: '600' },
  meta: { fontSize: 12.5, marginTop: 2, fontVariant: ['tabular-nums'] },
  val: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  empty: { textAlign: 'center', paddingVertical: 30, fontSize: 15 },
  moreBtn: { alignItems: 'center', paddingVertical: 14 },
  moreText: { fontSize: 14.5, fontWeight: '700' },
  foot: { fontSize: 12.5, marginHorizontal: 20, marginTop: 8, lineHeight: 18 },
});
