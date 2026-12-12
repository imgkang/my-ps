// 포트폴리오 › 요약 — 총 평가금액 + 손익 전환(오늘·이번 달·올해·누적), 원금·현금·XIRR, 계좌별 요약(눌러서 상세)
import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { AccountSheet, periodItems } from '@/components/AccountSheet';
import { PnlHero } from '@/components/PnlHero';
import { Card, Centered, SectionTitle } from '@/components/ui';
import { ACC_ORDER, accName, isWifeAcc } from '@/lib/accounts';
import { asOf, eok, pct, signedEok } from '@/lib/format';
import { pfRows, sinceLabel } from '@/lib/portfolio';
import { signColor, useTheme } from '@/lib/theme';
import { usePull } from '@/lib/usePull';
import { usePortfolio } from '@/lib/usePortfolio';

export default function Summary() {
  const t = useTheme();
  const { data, error, loading, reload } = usePortfolio();
  const pull = usePull(async () => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); await reload(); });
  const [accOpen, setAccOpen] = useState<string | null>(null); // 계좌 상세

  const refresh = async () => {
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    await reload();
  };
  const openAccount = () => router.navigate('/settings');

  if (!data) return <Centered loading={loading} message={error ?? (loading ? '' : '데이터가 없습니다')} action={error ? '다시 시도' : undefined} onAction={reload} link="설정 · 계정" onLink={openAccount} />;
  const d = data.derived.data;
  if (!d) return <Centered message={'아직 서버에 저장된 데이터가 없어요.\n웹에서 계좌를 먼저 등록해 주세요.'} action="새로고침" onAction={reload} link="설정 · 계정" onLink={openAccount} />;

  const { totalValue, totalPrincipal, xirr, totalCash } = d.totals;
  const pf = pfRows(data.holdings, d.prices ?? {}, Object.keys(d.accounts), totalCash);
  // 첫 입금일 이후 기간 — 「○년 ○개월 동안 연평균 수익률(XIRR)」
  const firstIn = data.txns.filter((x) => x.amount > 0 && x.date && x.accId in d.accounts).reduce<string | null>((m, x) => (!m || x.date < m ? x.date : m), null);
  const since = sinceLabel(firstIn);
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
      contentContainerStyle={{ paddingTop: 4, paddingBottom: 120 }}
      refreshControl={<RefreshControl refreshing={pull.pulling} onRefresh={pull.onPull} tintColor={t.accent} />}
    >

      <Card>
        <PnlHero label={`총 평가금액 · ${asOf(data.derived.pricedAt || d.computedAt)}`} value={totalValue}
          items={periodItems({ day: pf.day, dayBase: totalValue - pf.day, value: totalValue, principal: totalPrincipal, periods: d.totals.periods })} />
        <View style={[s.row, { borderTopColor: t.line }]}>
          <Metric label="원금" value={eok(totalPrincipal)} color={t.text} />
          <Metric label="현금" value={eok(totalCash)} color={t.text} />
          <Metric label="연환산(XIRR)" value={xirr == null ? '-' : pct(xirr * 100, 2)} color={xirr == null ? t.text : signColor(t, xirr)} />
        </View>
        {since && xirr != null ? (
          <Text style={[s.since, { color: t.sub }]}>
            {since.date} 이후 <Text style={{ color: t.text, fontWeight: '700' }}>{since.dur}</Text> 동안 연평균 수익률은{' '}
            <Text style={{ color: signColor(t, xirr), fontWeight: '800' }}>{pct(xirr * 100, 1)}</Text>
          </Text>
        ) : null}
      </Card>

      {groups.map((g) => (
        <View key={g.title}>
          <SectionTitle>{g.title}</SectionTitle>
          <Card style={{ paddingVertical: 4 }}>
            {g.ids.map((id, i) => {
              const a = d.accounts[id];
              const p = a.value - a.principal;
              return (
                <Pressable key={id} onPress={() => { Haptics.selectionAsync().catch(() => {}); setAccOpen(id); }}
                  style={({ pressed }) => [s.accRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }, pressed && { opacity: 0.6 }]}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.accName, { color: t.text }]}>{accName(id, data.settings)}</Text>
                    <Text style={[s.accSub, { color: t.sub }]}>원금 {eok(a.principal)}{a.xirr != null ? ` · XIRR ${pct(a.xirr * 100, 1)}` : ''}</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[s.accVal, { color: t.text }]}>{eok(a.value)}</Text>
                    <Text style={[s.accSub, { color: signColor(t, p) }]}>{signedEok(p)}{a.principal > 0 ? ` (${pct((p / a.principal) * 100, 1)})` : ''}</Text>
                  </View>
                  <Text style={[s.chev, { color: t.sub }]}>›</Text>
                </Pressable>
              );
            })}
          </Card>
        </View>
      ))}
      <Text style={[s.foot, { color: t.sub }]}>계좌를 누르면 기간별 손익·원금 출처·보유 종목을 볼 수 있어요.</Text>
      <AccountSheet accId={accOpen} data={data} onClose={() => setAccOpen(null)} onSaved={() => { reload(); }} />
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
  since: { fontSize: 13, marginTop: 12, lineHeight: 19 },
  chev: { fontSize: 20, marginLeft: 8, marginTop: -2 },
  foot: { fontSize: 12.5, marginHorizontal: 20, marginTop: 4, lineHeight: 18 },
  accVal: { fontSize: 17, fontWeight: '700', fontVariant: ['tabular-nums'] },
});
