// 기록 › 배당 — 실제 배당 + ETF 분배금 자료로 추정한 예상 배당. 계산은 서버(/api/mypm/dividends)
import { useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Alert } from '@/lib/alert';
import * as Haptics from 'expo-haptics';
import { DividendEditor, type DivDraft } from '@/components/DividendEditor';
import { StackBars } from '@/components/StackBars';
import { Card, Centered, SectionTitle } from '@/components/ui';
import { accName } from '@/lib/accounts';
import { api, AuthError, type DivEntry, type DividendView, type DivRecordView } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { eok, won } from '@/lib/format';
import { useTheme, type Theme } from '@/lib/theme';
import { usePull } from '@/lib/usePull';
import { usePortfolio } from '@/lib/usePortfolio';

const tap = () => Haptics.selectionAsync().catch(() => {});
const DIV = '#6366f1', DIV_EST = '#c7d2fe';

function Pills<K extends string>({ items, value, onChange, t }: { items: readonly (readonly [K, string])[]; value: K; onChange: (k: K) => void; t: Theme }) {
  return (
    <View style={[s.pills, { backgroundColor: t.chip }]}>
      {items.map(([k, label]) => {
        const on = k === value;
        return (
          <Pressable key={k} onPress={() => { tap(); onChange(k); }} style={[s.pill, on && { backgroundColor: t.card }]}>
            <Text style={[s.pillText, { color: on ? t.text : t.sub }]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}
const EstTag = ({ t }: { t: Theme }) => <Text style={[s.est, { color: DIV, backgroundColor: DIV + '1a' }]}>예상</Text>;

export default function Dividends() {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const { data, reload, loading } = usePortfolio();
  const pull = usePull(async () => { tap(); await reload(); });
  const [year, setYear] = useState(new Date().getFullYear());
  const [view, setView] = useState<DividendView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [chart, setChart] = useState<'month' | 'year'>('month');
  const [sel, setSel] = useState<number | null>(null);
  const [mode, setMode] = useState<'stock' | 'account'>('stock');
  const [editor, setEditor] = useState<{ rec: DivRecordView | null; draft?: DivDraft } | null>(null); // 배당 추가·수정 시트
  const [pendAll, setPendAll] = useState(false); // 확정 안 된 예상 배당 — 처음엔 5건만
  const [busyKey, setBusyKey] = useState<string | null>(null); // 확정 저장 중인 예상 항목
  const dataVersion = data?.derived.dataVersion;

  useEffect(() => {
    if (!token) return;
    let alive = true;
    setErr(null);
    api.dividends(token, year).then((v) => { if (alive) setView(v); }).catch(async (e) => {
      if (e instanceof AuthError) { await signOut(); return; }
      if (alive) setErr(e instanceof Error ? e.message : '불러오기 실패');
    });
    return () => { alive = false; };
  }, [token, year, dataVersion, signOut]);

  if (!data || !view || view.year !== year) return <Centered loading={!err} message={err ?? ''} />;

  const settings = data.settings;
  const accIds = Object.keys(data.derived.data?.accounts ?? {});
  const cur = new Date().getFullYear();
  const yrs = Array.from(new Set([...view.years.map((y) => y.year), cur])).sort((a, b) => a - b);
  const yi = yrs.indexOf(year);
  const go = (d: number) => { const ny = yrs[yi + d]; if (ny) { tap(); setYear(ny); setSel(null); } };
  const curMonth = year === cur ? new Date().getMonth() : year < cur ? 11 : 0;
  const mi = chart === 'month' ? (sel ?? curMonth) : null;
  const m = mi != null ? view.months[mi] : null;
  const monthEntries = mi != null ? view.entries.filter((e) => e.month === mi + 1).sort((a, b) => b.amt - a.amt) : [];
  const list = mode === 'stock'
    ? view.byStock.map((x) => ({ key: x.code, name: x.name, amt: x.amt, est: x.estimated }))
    : view.byAccount.map((x) => ({ key: x.accId, name: x.accId === '__unc__' ? '계좌 미지정' : accName(x.accId, settings), amt: x.amt, est: x.estimated }));

  // 예상 배당 → 실제 기록 (웹 「✓ 확정」 / 「실제 배당 기록」)
  const pad2 = (x: number) => String(x).padStart(2, '0');
  const estDate = (e: DivEntry) => `${year}-${pad2(e.month)}-${pad2(e.day || 1)}`;
  const todayStr = (() => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; })();
  const pending = view.entries.filter((e) => e.auto && e.ps && estDate(e) <= todayStr).sort((a, b) => (estDate(a) < estDate(b) ? 1 : -1));
  const showNeg = (neg: { accId: string; cash: number }[]) => {
    if (neg.length) Alert.alert('현금이 부족한 계좌가 있어요', neg.map((n) => `${accName(n.accId, settings)}: ${won(n.cash)}원`).join('\n'));
  };
  const confirmEst = (e: DivEntry) => {
    if (!token) return;
    Alert.alert(`${e.name} ${e.month}월`, `예상 ${won(Math.round(e.amt))}원을 실제 배당으로 확정할까요?\n확정하면 계좌 현금에 들어가고, 이후엔 일반 기록처럼 고치거나 지울 수 있어요.`, [
      { text: '취소', style: 'cancel' },
      { text: '확정', onPress: async () => {
        const key = e.code + ':' + e.month;
        setBusyKey(key);
        try {
          const r = await api.editDividend(token, { op: 'confirm', year, month: e.month, code: e.code });
          Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
          reload();
          showNeg(r.negative);
        } catch (err) {
          if (err instanceof AuthError) { await signOut(); return; }
          Alert.alert('확정하지 못했어요', err instanceof Error ? err.message : '잠시 후 다시 시도해 주세요');
        } finally { setBusyKey(null); }
      } },
    ]);
  };
  const recordEst = (e: DivEntry) => setEditor({ rec: null, draft: { date: estDate(e), perShare: { [e.code]: e.ps || 0 }, shares: { [e.code]: e.shares ?? {} } } });
  const estMenu = (e: DivEntry) => {
    tap();
    if (!e.ps) return;
    Alert.alert(`${e.name} ${e.month}월 예상 ${won(Math.round(e.amt))}원`, '실제로 받은 배당으로 기록할까요?', [
      { text: '그대로 확정', onPress: () => confirmEst(e) },
      { text: '금액 고쳐서 기록', onPress: () => recordEst(e) },
      { text: '취소', style: 'cancel' },
    ]);
  };

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: 4, paddingBottom: 120 }}
      refreshControl={<RefreshControl refreshing={pull.pulling} onRefresh={pull.onPull} tintColor={t.accent} />}
    >
      <View style={s.yearBar}>
        <Pressable onPress={() => go(-1)} disabled={yi <= 0} hitSlop={12}><Text style={[s.arrow, { color: yi <= 0 ? t.line : t.text }]}>‹</Text></Pressable>
        <Text style={[s.yearText, { color: t.text }]}>{year}년</Text>
        <Pressable onPress={() => go(1)} disabled={yi >= yrs.length - 1} hitSlop={12}><Text style={[s.arrow, { color: yi >= yrs.length - 1 ? t.line : t.text }]}>›</Text></Pressable>
      </View>

      <Card>
        <Text style={[s.label, { color: t.sub }]}>{year}년 배당 합계</Text>
        <Text style={[s.big, { color: t.text }]}>{won(view.total)}<Text style={[s.unit, { color: t.sub }]}> 원</Text></Text>
        <View style={s.chips}>
          <View style={[s.chip, { backgroundColor: DIV + '1a' }]}><Text style={[s.chipText, { color: DIV }]}>받은 배당 {eok(view.actual)}</Text></View>
          {view.estimated > 0 ? <View style={[s.chip, { backgroundColor: t.chip }]}><Text style={[s.chipText, { color: t.sub }]}>예상 {eok(view.estimated)}</Text></View> : null}
        </View>
        <View style={[s.yoc, { borderTopColor: t.line }]}>
          <Text style={[s.k, { color: t.sub }]}>투자배당률</Text>
          <Text style={[s.v, { color: t.text }]}>
            {view.yoc ? `${view.yoc.rate.toFixed(2)}%` : '--%'}
            {view.yoc ? <Text style={[s.basis, { color: t.sub }]}>  원금 {eok(view.yoc.principal)} 기준</Text> : null}
          </Text>
        </View>
      </Card>

      <Card>
        <View style={s.cardHead}>
          <Text style={[s.cardTitle, { color: t.text }]}>{chart === 'month' ? '월별 배당' : '연도별 배당'}</Text>
          <Pills items={[['month', '월별'], ['year', '연도별']] as const} value={chart} onChange={(k) => { setChart(k); setSel(null); }} t={t} />
        </View>
        {chart === 'month' ? (
          <>
            <StackBars labels={view.months.map((x) => String(x.month))} a={view.months.map((x) => x.actual)} b={view.months.map((x) => x.estimated)}
              colorA={DIV} colorB={DIV_EST} selected={mi} onSelect={setSel} />
            <View style={s.legend}>
              <View style={[s.dot, { backgroundColor: DIV }]} /><Text style={[s.legendText, { color: t.sub }]}>받은 배당</Text>
              <View style={[s.dot, { backgroundColor: DIV_EST, marginLeft: 12 }]} /><Text style={[s.legendText, { color: t.sub }]}>예상</Text>
            </View>
            {m ? (
              <View style={[s.info, { backgroundColor: t.chip }]}>
                <View style={s.infoRow}>
                  <Text style={[s.infoTitle, { color: t.text }]}>{year}년 {m.month}월</Text>
                  <Text style={[s.infoTitle, { color: t.text }]}>{won(m.actual + m.estimated)}원</Text>
                </View>
                {monthEntries.length === 0 ? <Text style={[s.infoK, { color: t.sub }]}>배당 없음</Text> : null}
                {monthEntries.map((e, k) => (
                  <Pressable key={e.code + k} disabled={!e.auto || !e.ps} onPress={() => estMenu(e)} style={s.infoRow}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                      <Text style={[s.infoK, { color: t.sub }]} numberOfLines={1}>{e.name}</Text>
                      {e.auto ? <EstTag t={t} /> : null}
                    </View>
                    <Text style={[s.infoV, { color: t.text }]}>{won(e.amt)}{e.auto && e.ps ? <Text style={{ color: t.accent }}>  ›</Text> : null}</Text>
                  </Pressable>
                ))}
                {monthEntries.some((e) => e.auto && e.ps) ? <Text style={[s.infoK, { color: t.sub, fontSize: 12.5 }]}>「예상」을 누르면 실제 배당으로 기록할 수 있어요</Text> : null}
              </View>
            ) : null}
          </>
        ) : (
          <>
            <StackBars labels={view.years.map((y) => `'${String(y.year).slice(2)}`)} a={view.years.map((y) => y.total)} colorA={DIV}
              selected={view.years.findIndex((y) => y.year === year)} onSelect={(i) => { setYear(view.years[i].year); }}
              labelEvery={Math.ceil(view.years.length / 8)} />
            <Text style={[s.hint, { color: t.sub }]}>막대를 누르면 그 해로 이동해요</Text>
          </>
        )}
      </Card>

      <SectionTitle right={<Pills items={[['stock', '종목별'], ['account', '계좌별']] as const} value={mode} onChange={setMode} t={t} />}>{year}년 구성</SectionTitle>
      <Card style={{ paddingVertical: 6 }}>
        {list.length === 0 ? <Text style={[s.empty, { color: t.sub }]}>배당이 없어요</Text> : null}
        {list.map((x, k) => {
          const share = view.total > 0 ? x.amt / view.total : 0;
          return (
            <View key={x.key} style={[s.bRow, k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
              <View style={s.bHead}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flex: 1 }}>
                  <Text style={[s.bName, { color: t.text }]} numberOfLines={1}>{x.name}</Text>
                  {x.est > 0 ? <EstTag t={t} /> : null}
                </View>
                <Text style={[s.bAmt, { color: t.text }]}>{eok(x.amt)}</Text>
              </View>
              <View style={s.bBarRow}>
                <View style={[s.bTrack, { backgroundColor: t.chip }]}>
                  <View style={{ width: `${Math.max(1, share * 100)}%`, height: '100%', borderRadius: 3, backgroundColor: DIV }} />
                </View>
                <Text style={[s.bPct, { color: t.sub }]}>{(share * 100).toFixed(1)}%</Text>
              </View>
            </View>
          );
        })}
      </Card>

      {pending.length ? (
        <>
          <SectionTitle>확정 안 된 예상 배당</SectionTitle>
          <Card style={{ paddingVertical: 4 }}>
            <Text style={[s.pendHint, { color: t.sub }]}>지급일이 지났어요. 실제로 받았으면 확정해 주세요.</Text>
            {(pendAll ? pending : pending.slice(0, 5)).map((e) => {
              const key = e.code + ':' + e.month;
              return (
                <View key={key} style={[s.rRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                  <Pressable onPress={() => estMenu(e)} style={{ flex: 1, paddingRight: 10 }}>
                    <Text style={[s.rDate, { color: t.text }]}>{pad2(e.month)}.{pad2(e.day || 1)}  <Text style={{ fontWeight: '700' }}>{won(Math.round(e.amt))}</Text></Text>
                    <Text style={[s.rItems, { color: t.sub }]} numberOfLines={1}>{e.name} · 주당 {won(e.ps || 0)}원</Text>
                  </Pressable>
                  <Pressable onPress={() => { tap(); confirmEst(e); }} disabled={busyKey === key} hitSlop={6} style={[s.okBtn, { borderColor: t.accent }]}>
                    <Text style={[s.okText, { color: t.accent }]}>{busyKey === key ? '저장 중' : '확정'}</Text>
                  </Pressable>
                </View>
              );
            })}
            {pending.length > 5 ? (
              <Pressable onPress={() => { tap(); setPendAll((v) => !v); }} style={[s.more, { borderTopColor: t.line }]}>
                <Text style={[s.okText, { color: t.accent }]}>{pendAll ? '접기' : `${pending.length - 5}건 더 보기`}</Text>
              </Pressable>
            ) : null}
          </Card>
        </>
      ) : null}

      <SectionTitle right={
        <Pressable onPress={() => { tap(); setEditor({ rec: null }); }} hitSlop={8} style={[s.addBtn, { backgroundColor: t.accent }]}>
          <Text style={s.addText}>＋ 추가</Text>
        </Pressable>
      }>{year}년 배당 기록</SectionTitle>
      <Card style={{ paddingVertical: 4 }}>
        {view.records.length === 0 ? <Text style={[s.empty, { color: t.sub }]}>직접 입력한 기록이 없어요</Text> : null}
        {view.records.map((r, k) => (
          <Pressable key={r.id} onPress={() => { tap(); setEditor({ rec: r }); }} style={({ pressed }) => [s.rRow, k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }, pressed && { opacity: 0.6 }]}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[s.rDate, { color: t.text }]}>{r.date.slice(5).replace('-', '.')}</Text>
              <Text style={[s.rItems, { color: t.sub }]} numberOfLines={2}>
                {r.misc ? `기타${r.memo ? ' · ' + r.memo : ''}${r.skipCash ? ' (현금 미반영)' : ''}` : r.items.map((i) => i.name).join(', ')}
              </Text>
            </View>
            <Text style={[s.rAmt, { color: t.text }]}>{won(r.total)}</Text>
            <Text style={[s.chev, { color: t.sub }]}>›</Text>
          </Pressable>
        ))}
      </Card>
      <Text style={[s.foot, { color: t.sub }]}>「예상」은 ETF 분배금 자료와 보유 수량으로 추정한 금액이에요. 실제 배당을 기록하면 그 달은 기록 금액으로 바뀌어요.</Text>
      <DividendEditor
        visible={!!editor}
        rec={editor?.rec ?? null}
        draft={editor?.draft ?? null}
        accIds={accIds}
        holdings={data.holdings}
        settings={settings}
        onClose={() => setEditor(null)}
        onSaved={(neg) => {
          setEditor(null);
          reload();
          showNeg(neg);
        }}
      />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  yearBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 22, paddingBottom: 10 },
  arrow: { fontSize: 30, fontWeight: '400', lineHeight: 32 },
  yearText: { fontSize: 19, fontWeight: '800', fontVariant: ['tabular-nums'] },
  label: { fontSize: 14 },
  big: { fontSize: 30, fontWeight: '800', marginTop: 6, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 17, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  chip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  chipText: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  yoc: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginTop: 14, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  k: { fontSize: 14 },
  v: { fontSize: 16, fontWeight: '800', fontVariant: ['tabular-nums'] },
  basis: { fontSize: 12.5, fontWeight: '500' },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  pills: { flexDirection: 'row', borderRadius: 10, padding: 2 },
  pill: { borderRadius: 8, paddingHorizontal: 10, paddingVertical: 5 },
  pillText: { fontSize: 12.5, fontWeight: '700' },
  legend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, marginRight: 5 },
  legendText: { fontSize: 12.5 },
  info: { borderRadius: 12, padding: 12, marginTop: 12, gap: 6 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
  infoTitle: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  infoK: { fontSize: 13.5, flexShrink: 1 },
  infoV: { fontSize: 13.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  est: { fontSize: 10.5, fontWeight: '800', borderRadius: 5, paddingHorizontal: 5, paddingVertical: 1, overflow: 'hidden' },
  hint: { fontSize: 12.5, textAlign: 'center', marginTop: 10 },
  bRow: { paddingVertical: 11, gap: 7 },
  bHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  bName: { fontSize: 15, fontWeight: '600', flexShrink: 1 },
  bAmt: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  bBarRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bTrack: { flex: 1, height: 6, borderRadius: 3, overflow: 'hidden' },
  bPct: { fontSize: 12.5, width: 44, textAlign: 'right', fontVariant: ['tabular-nums'] },
  rRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11 },
  rDate: { fontSize: 15, fontWeight: '600', fontVariant: ['tabular-nums'] },
  rItems: { fontSize: 13, marginTop: 2 },
  pendHint: { fontSize: 13, paddingTop: 8, paddingBottom: 6 },
  more: { alignItems: 'center', paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth },
  okBtn: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  okText: { fontSize: 13, fontWeight: '700' },
  chev: { fontSize: 20, marginLeft: 8, marginTop: -2 },
  addBtn: { borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 },
  addText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  rAmt: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  empty: { textAlign: 'center', paddingVertical: 12, fontSize: 15 },
  foot: { fontSize: 12.5, marginHorizontal: 20, marginTop: 4, lineHeight: 18 },
});
