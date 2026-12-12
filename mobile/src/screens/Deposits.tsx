// 기록 › 원금 — 계좌별 입출금(원금) 기록
//   합계·세공/퇴직금/안세공 구분은 서버 계산(/api/derived), 연도별 합계·목록은 기록을 단순 집계해 표시
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Alert } from '@/lib/alert';
import * as Haptics from 'expo-haptics';
import { TxnEditor } from '@/components/TxnEditor';
import { Card, Centered, SectionTitle } from '@/components/ui';
import { accName } from '@/lib/accounts';
import type { FundSources, Txn } from '@/lib/api';
import { eok, won } from '@/lib/format';
import { useTheme, type Theme } from '@/lib/theme';
import { usePortfolio } from '@/lib/usePortfolio';

const tap = () => Haptics.selectionAsync().catch(() => {});
const SRC_COLORS = { retire: '#7c3aed', segong: '#0284c7', anse: '#d97706' } as const;

function SourceChips({ src }: { src?: FundSources }) {
  if (!src) return null;
  const items = ([['retire', '퇴직금'], ['segong', '세공'], ['anse', '안세공']] as const).filter(([k]) => src[k] > 0);
  if (!items.length) return null;
  return (
    <View style={s.chips}>
      {items.map(([k, label]) => (
        <View key={k} style={[s.srcChip, { backgroundColor: SRC_COLORS[k] + '1a' }]}>
          <Text style={[s.srcChipText, { color: SRC_COLORS[k] }]}>{label} {eok(src[k])}</Text>
        </View>
      ))}
    </View>
  );
}

// 연도별 순입금 막대 — 막대를 누르면 아래 정보 카드에 그 해 내역
function YearBars({ years, sums, selected, onSelect, t }: { years: string[]; sums: number[]; selected: number; onSelect: (i: number) => void; t: Theme }) {
  const max = Math.max(0, ...sums), min = Math.min(0, ...sums);
  const span = max - min || 1;
  const H = 150;
  const zeroY = (max / span) * H; // 위에서부터 0선까지
  const step = Math.ceil(years.length / 6); // x축 글자는 띄엄띄엄
  return (
    <View>
      <View style={{ height: H, flexDirection: 'row', alignItems: 'stretch', gap: 4 }}>
        {sums.map((v, i) => {
          const h = Math.max(2, (Math.abs(v) / span) * H);
          const on = i === selected;
          const color = v >= 0 ? t.accent : t.down;
          return (
            <Pressable key={years[i]} style={{ flex: 1 }} onPress={() => { tap(); onSelect(i); }}>
              <View style={{ position: 'absolute', left: 0, right: 0, top: v >= 0 ? zeroY - h : zeroY, height: h, borderRadius: 4, backgroundColor: color, opacity: on ? 1 : 0.45 }} />
            </Pressable>
          );
        })}
      </View>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.line }} />
      <View style={{ flexDirection: 'row', gap: 4, marginTop: 6 }}>
        {years.map((y, i) => (
          <Text key={y} style={[s.axis, { color: i === selected ? t.text : t.sub, fontWeight: i === selected ? '700' : '400' }]}>
            {i % step === (years.length - 1) % step || i === selected ? `'${y.slice(2)}` : ''}
          </Text>
        ))}
      </View>
    </View>
  );
}

export default function Deposits() {
  const t = useTheme();
  const { data, error, loading, reload } = usePortfolio();
  const [acc, setAcc] = useState<string | null>(null); // 선택한 계좌(없으면 전체)
  const [showZero, setShowZero] = useState(false);
  const [yearSel, setYearSel] = useState<number | null>(null);
  const [editor, setEditor] = useState<{ txn: Txn | null } | null>(null); // 입출금 추가·수정 시트

  const accIds = useMemo(() => Object.keys(data?.derived.data?.accounts ?? {}), [data]);
  const txns = useMemo(
    () => (data?.txns ?? []).filter((x) => x.date && accIds.includes(x.accId) && (!acc || x.accId === acc)),
    [data, accIds, acc],
  );
  // 연도별 단순 합계(첫 기록 연도 ~ 마지막 연도, 빈 해도 채움)
  const chart = useMemo(() => {
    if (!txns.length) return null;
    const ys = txns.map((x) => Number(x.date.slice(0, 4)));
    const years: string[] = [];
    for (let y = Math.min(...ys); y <= Math.max(...ys); y++) years.push(String(y));
    const byYear: Record<string, Record<string, number>> = Object.fromEntries(years.map((y) => [y, {}]));
    for (const x of txns) {
      const m = byYear[x.date.slice(0, 4)];
      m[x.accId] = (m[x.accId] ?? 0) + (Number(x.amount) || 0);
    }
    const sums = years.map((y) => Object.values(byYear[y]).reduce((a, b) => a + b, 0));
    let run = 0;
    const cum = sums.map((v) => (run += v));
    return { years, byYear, sums, cum };
  }, [txns]);
  // 목록: 최근 순, 연도로 묶음
  const groups = useMemo(() => {
    const sorted = [...txns].sort((a, b) => b.date.localeCompare(a.date));
    const out: { year: string; items: Txn[]; sum: number }[] = [];
    for (const x of sorted) {
      const y = x.date.slice(0, 4);
      let g = out[out.length - 1];
      if (!g || g.year !== y) out.push((g = { year: y, items: [], sum: 0 }));
      g.items.push(x);
      g.sum += Number(x.amount) || 0;
    }
    return out;
  }, [txns]);

  if (!data) return <Centered loading={loading} message={error ?? ''} action={error ? '다시 시도' : undefined} onAction={reload} />;

  const d = data.derived.data;
  const settings = data.settings;
  const total = acc ? d?.accounts[acc]?.principal ?? 0 : d?.totals.totalPrincipal ?? 0;
  const src = acc ? d?.accounts[acc]?.fundSources : d?.totals.fundSources;
  const sel = chart ? Math.min(yearSel ?? chart.years.length - 1, chart.years.length - 1) : 0;
  const withRec = accIds.filter((id) => (d?.accounts[id]?.principal ?? 0) !== 0 || id === acc);
  const zeros = accIds.filter((id) => !withRec.includes(id));

  const pickAcc = (id: string) => { tap(); setAcc(acc === id ? null : id); setYearSel(null); };
  const openTxn = (x: Txn) => {
    tap();
    if (x.transfer || !x.id) { Alert.alert('계좌이전 기록', '계좌이전 기록은 웹에서 수정해 주세요.'); return; }
    setEditor({ txn: x });
  };

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: 4, paddingBottom: 120 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { tap(); reload(); }} tintColor={t.accent} />}
    >
      <Card>
        <Text style={[s.label, { color: t.sub }]}>{acc ? `${accName(acc, settings)} 순입금` : '전체 순입금 합계'}</Text>
        <Text style={[s.big, { color: t.text }]}>{total ? won(total) : '-'}{total ? <Text style={[s.unit, { color: t.sub }]}> 원</Text> : null}</Text>
        <SourceChips src={src} />
        {acc ? (
          <Pressable onPress={() => { tap(); setAcc(null); setYearSel(null); }} hitSlop={8}>
            <Text style={[s.clear, { color: t.accent }]}>전체 계좌 보기</Text>
          </Pressable>
        ) : null}
      </Card>

      {chart ? (
        <Card>
          <Text style={[s.cardTitle, { color: t.text }]}>연도별 순입금</Text>
          <YearBars years={chart.years} sums={chart.sums} selected={sel} onSelect={setYearSel} t={t} />
          {/* 그래프 값 정보는 그래프 카드 안에 */}
          <View style={[s.info, { backgroundColor: t.chip }]}>
            <View style={s.infoHead}>
              <Text style={[s.infoTitle, { color: t.text }]}>{chart.years[sel]}년</Text>
              <Text style={[s.infoTotal, { color: chart.sums[sel] < 0 ? t.down : t.text }]}>{chart.sums[sel] > 0 ? '+' : ''}{eok(chart.sums[sel])}</Text>
            </View>
            {!acc
              ? Object.entries(chart.byYear[chart.years[sel]]).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).map(([id, v]) => (
                  <View key={id} style={s.infoRow}>
                    <Text style={[s.infoLabel, { color: t.sub }]}>{accName(id, settings)}</Text>
                    <Text style={[s.infoVal, { color: v < 0 ? t.down : t.text }]}>{v > 0 ? '+' : ''}{eok(v)}</Text>
                  </View>
                ))
              : null}
            <View style={s.infoRow}>
              <Text style={[s.infoLabel, { color: t.sub }]}>누적</Text>
              <Text style={[s.infoVal, { color: t.text }]}>{eok(chart.cum[sel])}</Text>
            </View>
          </View>
        </Card>
      ) : null}

      <SectionTitle>계좌별</SectionTitle>
      <Card style={{ paddingVertical: 4 }}>
        {[...withRec, ...(showZero ? zeros : [])].map((id, i) => {
          const a = d?.accounts[id];
          const on = id === acc;
          return (
            <Pressable key={id} onPress={() => pickAcc(id)}
              style={[s.accRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
              <View style={{ flex: 1 }}>
                <View style={s.accHead}>
                  <Text style={[s.accName, { color: on ? t.accent : t.text }]}>{accName(id, settings)}</Text>
                  <Text style={[s.accVal, { color: a?.principal ? (a.principal < 0 ? t.down : t.text) : t.sub }]}>
                    {a?.principal ? `${won(a.principal)}원` : '기록 없음'}
                  </Text>
                </View>
                <SourceChips src={a?.fundSources} />
              </View>
              {on ? <View style={[s.dot, { backgroundColor: t.accent }]} /> : null}
            </Pressable>
          );
        })}
        {zeros.length ? (
          <Pressable onPress={() => { tap(); setShowZero(!showZero); }} style={[s.zeroBtn, { borderTopColor: t.line }]}>
            <Text style={[s.zeroText, { color: t.sub }]}>기록 없는 계좌 {zeros.length}개 {showZero ? '접기 ▲' : '보기 ▼'}</Text>
          </Pressable>
        ) : null}
      </Card>

      <SectionTitle right={
        <Pressable onPress={() => { tap(); setEditor({ txn: null }); }} hitSlop={8} style={[s.addBtn, { backgroundColor: t.accent }]}>
          <Text style={s.addText}>＋ 입출금 추가</Text>
        </Pressable>
      }>입출금 내역</SectionTitle>
      {groups.length === 0 ? (
        <Card><Text style={[s.empty, { color: t.sub }]}>아직 입출금 기록이 없어요.</Text></Card>
      ) : null}
      {groups.map((g) => (
        <Card key={g.year} style={{ paddingVertical: 4 }}>
          <View style={[s.yearHead, { borderBottomColor: t.line }]}>
            <Text style={[s.yearTitle, { color: t.text }]}>{g.year}년</Text>
            <Text style={[s.yearSum, { color: g.sum < 0 ? t.down : t.sub }]}>{g.items.length}건 · {g.sum > 0 ? '+' : ''}{eok(g.sum)}</Text>
          </View>
          {g.items.map((x, i) => {
            const amt = Number(x.amount) || 0;
            const tag = x.transfer ? (x.transfer.role === 'to' ? '이전 받음' : '이전 보냄') : amt < 0 ? '출금' : '입금';
            return (
              <Pressable key={x.id ?? `${x.date}_${i}`} onPress={() => openTxn(x)} style={({ pressed }) => [s.txRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }, pressed && { opacity: 0.6 }]}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={[s.txAcc, { color: t.text }]} numberOfLines={1}>{acc ? tag : accName(x.accId, settings)}</Text>
                  <Text style={[s.txMeta, { color: t.sub }]}>
                    {x.date.slice(5).replace('-', '.')}{acc ? '' : ` · ${tag}`}{x.anse ? ` · 안세공 ${eok(x.anse)}` : ''}
                  </Text>
                </View>
                <Text style={[s.txAmt, { color: amt < 0 ? t.down : t.text }]}>{amt > 0 ? '+' : amt < 0 ? '−' : ''}{won(Math.abs(amt))}</Text>
              </Pressable>
            );
          })}
        </Card>
      ))}

      <TxnEditor
        visible={!!editor}
        txn={editor?.txn ?? null}
        accIds={accIds}
        defaultAcc={acc}
        settings={settings}
        onClose={() => setEditor(null)}
        onSaved={() => { setEditor(null); reload(); }}
      />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  label: { fontSize: 14 },
  big: { fontSize: 30, fontWeight: '800', marginTop: 6, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 17, fontWeight: '600' },
  clear: { fontSize: 14, fontWeight: '600', marginTop: 12 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  srcChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  srcChipText: { fontSize: 12.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  cardTitle: { fontSize: 16, fontWeight: '700', marginBottom: 14 },
  axis: { flex: 1, fontSize: 11, textAlign: 'center', fontVariant: ['tabular-nums'] },
  info: { borderRadius: 12, padding: 12, marginTop: 14, gap: 6 },
  infoHead: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 },
  infoTitle: { fontSize: 15, fontWeight: '700' },
  infoTotal: { fontSize: 15, fontWeight: '800', fontVariant: ['tabular-nums'] },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between' },
  infoLabel: { fontSize: 13.5 },
  infoVal: { fontSize: 13.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  accRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13 },
  accHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  accName: { fontSize: 16, fontWeight: '600' },
  accVal: { fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  dot: { width: 6, height: 6, borderRadius: 3, marginLeft: 8 },
  zeroBtn: { paddingVertical: 12, alignItems: 'center', borderTopWidth: StyleSheet.hairlineWidth },
  zeroText: { fontSize: 14, fontWeight: '600' },
  yearHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  yearTitle: { fontSize: 15, fontWeight: '700' },
  yearSum: { fontSize: 13.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  txRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11 },
  txAcc: { fontSize: 15, fontWeight: '600' },
  txMeta: { fontSize: 13, marginTop: 2 },
  txAmt: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  addBtn: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  addText: { color: '#fff', fontSize: 13.5, fontWeight: '700' },
  empty: { textAlign: 'center', paddingVertical: 12, fontSize: 15 },
});
