// 계좌 상세 시트 — 웹 「계좌별 상태 보기」(계좌 상세 모달 + 계좌 요약표)를 앱식으로
//   평가액·손익 전환(오늘/이번 달/올해/누적), 원금·XIRR·현금·비중, 원금 출처, 계좌의 보유 종목
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CashSheet } from '@/components/CashSheet';
import { PnlHero, type PnlItem } from '@/components/PnlHero';
import { accName, isIsaAcc } from '@/lib/accounts';
import { eok, pct, won } from '@/lib/format';
import { pfRows } from '@/lib/portfolio';
import { signColor, useTheme } from '@/lib/theme';
import type { PortfolioData } from '@/lib/usePortfolio';

export function periodItems(p: { day: number; dayBase: number; value: number; principal: number; periods?: import('@/lib/api').Periods }): PnlItem[] {
  const now = new Date();
  const from = (s?: string) => (s ? `${Number(s.slice(5, 7))}/${Number(s.slice(8, 10))}` : '');
  return [
    { key: 'day', label: '오늘', change: p.day, rate: p.dayBase > 0 ? (p.day / p.dayBase) * 100 : null, note: '전일 종가 대비 보유 종목 평가 변동' },
    { key: 'month', label: `${now.getMonth() + 1}월`, change: p.periods?.month?.change ?? null, rate: p.periods?.month?.rate ?? null,
      note: p.periods?.month ? `${from(p.periods.month.from)} 계좌기록 이후 · 입출금 제외` : '지난달 계좌기록이 없어요' },
    { key: 'year', label: `${now.getFullYear()}년`, change: p.periods?.year?.change ?? null, rate: p.periods?.year?.rate ?? null,
      note: p.periods?.year ? `작년 마지막 기록(${from(p.periods.year.from)}) 이후 · 입출금 제외` : '작년 계좌기록이 없어요' },
    { key: 'total', label: '누적', change: p.principal > 0 ? p.value - p.principal : null, rate: p.principal > 0 ? ((p.value - p.principal) / p.principal) * 100 : null,
      note: `원금 ${eok(p.principal)} 대비` },
  ];
}

export function AccountSheet({ accId, data, onClose, onSaved }: { accId: string | null; data: PortfolioData; onClose: () => void; onSaved?: () => void }) {
  const t = useTheme();
  const [cashOpen, setCashOpen] = useState(false);
  const d = data.derived.data;
  const a = accId ? d?.accounts[accId] : undefined;
  const cash = accId ? Number(data.cash[accId]) || 0 : 0;
  const pf = accId ? pfRows(data.holdings, d?.prices ?? {}, [accId], cash) : null;
  const total = d?.totals.totalValue ?? 0;
  const fs = a?.fundSources;
  return (
    <Modal visible={!!accId && !!a} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: t.bg }}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <View style={{ width: 40 }} />
          <Text style={[s.headTitle, { color: t.text }]}>{accId ? accName(accId, data.settings) : ''}</Text>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.accent }]}>닫기</Text></Pressable>
        </View>
        {a && pf && accId ? (
          <ScrollView contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 60 }}>
            <View style={[s.card, { backgroundColor: t.card, borderColor: t.line }]}>
              <PnlHero label="계좌 평가금액" value={a.value}
                items={periodItems({ day: pf.day, dayBase: a.value - pf.day, value: a.value, principal: a.principal, periods: a.periods })} />
              <View style={[s.grid, { borderTopColor: t.line }]}>
                <Metric k="원금" v={eok(a.principal)} />
                <Metric k="연환산(XIRR)" v={a.xirr == null ? '-' : pct(a.xirr * 100, 2)} color={a.xirr == null ? undefined : signColor(t, a.xirr)} />
                <Metric k="현금" v={eok(cash)} />
                <Metric k="전체 중 비중" v={total > 0 ? `${((a.value / total) * 100).toFixed(1)}%` : '-'} />
              </View>
            </View>

            {fs && (fs.segong || fs.retire || fs.anse) ? (
              <View style={[s.card, { backgroundColor: t.card, borderColor: t.line }]}>
                <Text style={[s.cardTitle, { color: t.text }]}>원금 출처</Text>
                {[['세액공제 받은 납입', fs.segong], ['퇴직금', fs.retire], [isIsaAcc(accId, data.settings) ? '' : '세액공제 안 받은 납입(안세공)', fs.anse]]
                  .filter(([l, v]) => l && Number(v) > 0).map(([l, v]) => (
                    <View key={String(l)} style={s.kv}><Text style={[s.k, { color: t.sub }]}>{l}</Text><Text style={[s.v, { color: t.text }]}>{won(Number(v))}원</Text></View>
                  ))}
              </View>
            ) : null}

            <View style={[s.card, { backgroundColor: t.card, borderColor: t.line, paddingVertical: 6 }]}>
              <Text style={[s.cardTitle, { color: t.text, marginTop: 8 }]}>보유 종목 {pf.rows.length}개</Text>
              {pf.rows.map((r, i) => (
                <View key={r.code} style={[s.row, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                  <View style={{ flex: 1, paddingRight: 8 }}>
                    <Text style={[s.name, { color: t.text }]} numberOfLines={1}>{r.name}</Text>
                    <Text style={[s.meta, { color: t.sub }]}>{won(r.qty)}주 · 평균 {won(r.avg)}원</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[s.val, { color: t.text }]}>{eok(r.value)}</Text>
                    <Text style={[s.meta, { color: r.profit == null ? t.sub : signColor(t, r.profit) }]}>
                      {r.profit == null ? '-' : `${r.profit >= 0 ? '+' : '−'}${eok(Math.abs(r.profit))} (${pct(r.rate, 1)})`}
                    </Text>
                  </View>
                </View>
              ))}
              <Pressable onPress={() => setCashOpen(true)} disabled={!onSaved}
                style={({ pressed }) => [s.row, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }, pressed && { opacity: 0.6 }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.name, { color: t.text }]}>현금</Text>
                  {onSaved ? <Text style={[s.meta, { color: t.sub }]}>눌러서 잔액 맞추기·조정</Text> : null}
                </View>
                <Text style={[s.val, { color: t.text }]}>{eok(cash)}</Text>
                {onSaved ? <Text style={[s.chev, { color: t.sub }]}>›</Text> : null}
              </Pressable>
            </View>
          </ScrollView>
        ) : null}
      </View>
      {onSaved ? <CashSheet visible={cashOpen} focusAcc={accId} data={data} onClose={() => setCashOpen(false)} onSaved={onSaved} /> : null}
    </Modal>
  );
}

function Metric({ k, v, color }: { k: string; v: string; color?: string }) {
  const t = useTheme();
  return (
    <View style={s.metric}>
      <Text style={[s.mk, { color: t.sub }]}>{k}</Text>
      <Text style={[s.mv, { color: color ?? t.text }]}>{v}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  headTitle: { fontSize: 17, fontWeight: '700' },
  headBtn: { fontSize: 16, fontWeight: '700', minWidth: 40, textAlign: 'right' },
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 16 },
  cardTitle: { fontSize: 16, fontWeight: '700', marginBottom: 6 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, rowGap: 12 },
  metric: { width: '50%' },
  mk: { fontSize: 13 },
  mv: { fontSize: 17, fontWeight: '700', marginTop: 3, fontVariant: ['tabular-nums'] },
  kv: { flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6 },
  k: { fontSize: 14 },
  v: { fontSize: 14.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  name: { fontSize: 15, fontWeight: '600' },
  meta: { fontSize: 12.5, marginTop: 3, fontVariant: ['tabular-nums'] },
  val: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  chev: { fontSize: 20, marginLeft: 8, marginTop: -2 },
});
