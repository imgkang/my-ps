// 기록 › 원금 — 계좌별 입출금(원금) 기록. 웹 「💰 원금 기록」과 같은 기능
//   합계·세공/퇴직금/안세공 구분은 서버 계산(/api/derived), 연도별 합계·목록은 기록을 단순 집계해 표시
//   입출금 한 건 / 과거 기록 일괄 추가 / 계좌이전(새로·편집·삭제) — 저장은 모두 서버 /api/mypm/deposits
import { useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Rect } from 'react-native-svg';
import * as Haptics from 'expo-haptics';
import { AccountChips } from '@/components/AccountChips';
import { BulkTxnSheet } from '@/components/BulkTxnSheet';
import { smoothPath } from '@/components/LineChart';
import { TransferSheet } from '@/components/TransferSheet';
import { TxnEditor } from '@/components/TxnEditor';
import { Card, Centered, SectionTitle } from '@/components/ui';
import { accName } from '@/lib/accounts';
import type { FundSources, Txn } from '@/lib/api';
import { eok, won } from '@/lib/format';
import { useTheme, type Theme } from '@/lib/theme';
import { usePull } from '@/lib/usePull';
import { usePortfolio } from '@/lib/usePortfolio';

const tap = () => Haptics.selectionAsync().catch(() => {});
const SRC_COLORS = { retire: '#7c3aed', segong: '#0284c7', anse: '#d97706' } as const;
// 계좌 색 — 웹 원금 그래프와 같은 순서
const ACC_COLORS = ['#3b82f6', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#ec4899', '#14b8a6', '#6366f1', '#f97316', '#06b6d4'];
const CUM_COLOR = '#0f766e';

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

// 연도별 순입금 막대(전체: 계좌별로 쌓음, 계좌 선택: 그 계좌) + 누적 총액 선(자체 눈금)
//   막대를 누르거나 끌면 그 해 선택 — 값은 그래프 카드 안 정보 카드에
function YearChart({ years, stacks, cum, selected, onSelect, t }: {
  years: string[]; stacks: { color: string; values: number[] }[]; cum: number[]; selected: number; onSelect: (i: number) => void; t: Theme;
}) {
  const [w, setW] = useState(0);
  const H = 170, top = 10, bot = 6;
  const n = years.length;
  const pos = years.map((_, i) => stacks.reduce((s, k) => s + Math.max(0, k.values[i]), 0));
  const neg = years.map((_, i) => stacks.reduce((s, k) => s + Math.min(0, k.values[i]), 0));
  const hi = Math.max(1, ...pos), lo = Math.min(0, ...neg);
  const Y = (v: number) => top + ((hi - v) / (hi - lo)) * (H - top - bot);
  const cHi = Math.max(1, ...cum), cLo = Math.min(0, ...cum);
  const CY = (v: number) => top + ((cHi - v) / (cHi - cLo)) * (H - top - bot);
  const slot = n ? w / n : 0, bw = Math.max(3, Math.min(28, slot * 0.62));
  const X = (i: number) => slot * i + slot / 2;
  const pick = (lx: number) => { if (!slot) return; const i = Math.max(0, Math.min(n - 1, Math.floor(lx / slot))); if (i !== selected) { tap(); onSelect(i); } };
  const step = Math.ceil(n / 6);
  return (
    <View>
      <View style={{ height: H }} onLayout={(e) => setW(e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => true} onMoveShouldSetResponder={() => true} onResponderTerminationRequest={() => true}
        onResponderGrant={(e) => pick(e.nativeEvent.locationX)} onResponderMove={(e) => pick(e.nativeEvent.locationX)}>
        {w > 0 ? (
          <Svg width={w} height={H} pointerEvents="none">
            <Line x1={0} x2={w} y1={Y(0)} y2={Y(0)} stroke={t.line} strokeWidth={1} />
            {years.map((y, i) => {
              let up = 0, dn = 0;
              const op = i === selected ? 1 : 0.5;
              return stacks.map((k, j) => {
                const v = k.values[i];
                if (!v) return null;
                const a = v > 0 ? up : dn, b = a + v;
                if (v > 0) up = b; else dn = b;
                const y1 = Y(Math.max(a, b)), y2 = Y(Math.min(a, b));
                return <Rect key={`${y}_${j}`} x={X(i) - bw / 2} y={y1} width={bw} height={Math.max(1.5, y2 - y1)} rx={Math.min(4, bw / 3)} fill={k.color} opacity={op} />;
              });
            })}
            <Line x1={X(selected)} x2={X(selected)} y1={0} y2={H} stroke={t.sub} strokeWidth={1} strokeDasharray="3,3" />
            <Path d={smoothPath(cum.map((v, i) => [X(i), CY(v)]))} stroke={CUM_COLOR} strokeWidth={2.5} fill="none" strokeLinecap="round" />
            <Circle cx={X(selected)} cy={CY(cum[selected] ?? 0)} r={4.5} fill={t.card} stroke={CUM_COLOR} strokeWidth={2.5} />
          </Svg>
        ) : null}
      </View>
      <View style={{ height: 18, marginTop: 6 }}>
        {years.map((y, i) => ((i % step === (n - 1) % step && Math.abs(i - selected) * slot >= 34) || i === selected) && w > 0 ? (
          <Text key={y} numberOfLines={1} style={[s.axis, { position: 'absolute', left: X(i) - 20, width: 40, color: i === selected ? t.text : t.sub, fontWeight: i === selected ? '700' : '400' }]}>
            '{y.slice(2)}
          </Text>
        ) : null)}
      </View>
    </View>
  );
}

export default function Deposits() {
  const t = useTheme();
  const { data, error, loading, reload } = usePortfolio();
  const pull = usePull(async () => { tap(); await reload(); });
  const [acc, setAcc] = useState<string | null>(null); // 선택한 계좌(없으면 전체)
  const [showZero, setShowZero] = useState(false);
  const [yearSel, setYearSel] = useState<number | null>(null);
  const [editor, setEditor] = useState<{ txn: Txn | null } | null>(null); // 입출금 추가·수정 시트
  const [bulk, setBulk] = useState(false);                                 // 과거 기록 일괄 추가
  const [transfer, setTransfer] = useState<{ id: string | null } | null>(null); // 계좌이전 새로·편집
  const [open, setOpen] = useState<Set<string> | null>(null);            // 펼친 연도(처음엔 가장 최근 해만)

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
    const stacks = acc
      ? [{ id: acc, color: '#60a5fa', values: sums }]
      : accIds.map((id, i) => ({ id, color: ACC_COLORS[i % ACC_COLORS.length], values: years.map((y) => byYear[y][id] ?? 0) })).filter((k) => k.values.some((v) => v));
    return { years, byYear, sums, cum, stacks };
  }, [txns, acc, accIds]);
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

  const allTxns = data.txns;
  const opened = open ?? new Set(groups.slice(0, 1).map((g) => g.year));
  const toggleYear = (y: string) => { tap(); const n = new Set(opened); if (n.has(y)) n.delete(y); else n.add(y); setOpen(n); };
  const colorOf = (id: string) => chart?.stacks.find((k) => k.id === id)?.color ?? t.sub;
  const pickAcc = (id: string) => { tap(); setAcc(acc === id ? null : id); setYearSel(null); setOpen(null); };
  const openTxn = (x: Txn) => {
    tap();
    if (!x.id) return;
    if (x.transfer) { setTransfer({ id: x.id }); return; }
    setEditor({ txn: x });
  };

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: 4, paddingBottom: 120 }}
      refreshControl={<RefreshControl refreshing={pull.pulling} onRefresh={pull.onPull} tintColor={t.accent} />}
    >
      {/* 계좌 선택 — 기록 › 계좌 화면과 같은 위치·모양 */}
      <AccountChips accIds={accIds} value={acc} onChange={(id) => { setAcc(id); setYearSel(null); setOpen(null); }} settings={settings} />

      {/* 추가 버튼은 스크롤 없이 바로 보이게 맨 위에 */}
      <View style={s.actions}>
        <Pressable onPress={() => { tap(); setEditor({ txn: null }); }} style={({ pressed }) => [s.action, { backgroundColor: t.accent, borderColor: t.accent, opacity: pressed ? 0.8 : 1 }]}>
          <Text style={[s.actionTitle, { color: '#fff' }]} numberOfLines={1} adjustsFontSizeToFit>＋ 입출금</Text>
        </Pressable>
        <Pressable onPress={() => { tap(); setBulk(true); }} style={({ pressed }) => [s.action, { flex: 1.35,  backgroundColor: t.card, borderColor: t.line, opacity: pressed ? 0.7 : 1 }]}>
          <Text style={[s.actionTitle, { color: t.text }]} numberOfLines={1} adjustsFontSizeToFit>과거 기록 추가</Text>
        </Pressable>
        <Pressable onPress={() => { tap(); setTransfer({ id: null }); }} style={({ pressed }) => [s.action, { backgroundColor: t.card, borderColor: t.line, opacity: pressed ? 0.7 : 1 }]}>
          <Text style={[s.actionTitle, { color: t.text }]} numberOfLines={1} adjustsFontSizeToFit>계좌이전</Text>
        </Pressable>
      </View>

      <Card>
        <Text style={[s.label, { color: t.sub }]}>{acc ? `${accName(acc, settings)} 순입금` : '전체 순입금 합계'}</Text>
        <Text style={[s.big, { color: t.text }]}>{total ? won(total) : '-'}{total ? <Text style={[s.unit, { color: t.sub }]}> 원</Text> : null}</Text>
        <SourceChips src={src} />
      </Card>

      {chart ? (
        <Card>
          <Text style={[s.cardTitle, { color: t.text }]}>연도별 순입금{acc ? ` · ${accName(acc, settings)}` : ''}</Text>
          <YearChart years={chart.years} stacks={chart.stacks} cum={chart.cum} selected={sel} onSelect={setYearSel} t={t} />
          <View style={s.legend}>
            {chart.stacks.map((k) => (
              <View key={k.id} style={s.legItem}><View style={[s.legDot, { backgroundColor: k.color }]} /><Text style={[s.legText, { color: t.sub }]}>{acc ? '연간 순입금' : accName(k.id, settings)}</Text></View>
            ))}
            <View style={s.legItem}><View style={[s.legDot, { backgroundColor: CUM_COLOR }]} /><Text style={[s.legText, { color: t.sub }]}>누적 총액</Text></View>
          </View>
          {/* 그래프 값 정보는 그래프 카드 안에 */}
          <View style={[s.info, { backgroundColor: t.chip }]}>
            <View style={s.infoHead}>
              <Text style={[s.infoTitle, { color: t.text }]}>{chart.years[sel]}년</Text>
              <Text style={[s.infoTotal, { color: chart.sums[sel] < 0 ? t.down : t.text }]}>{chart.sums[sel] > 0 ? '+' : ''}{eok(chart.sums[sel])}</Text>
            </View>
            {!acc
              ? Object.entries(chart.byYear[chart.years[sel]]).filter(([, v]) => v).sort((a, b) => b[1] - a[1]).map(([id, v]) => (
                  <View key={id} style={s.infoRow}>
                    <View style={s.legItem}><View style={[s.legDot, { backgroundColor: colorOf(id) }]} /><Text style={[s.infoLabel, { color: t.sub }]}>{accName(id, settings)}</Text></View>
                    <Text style={[s.infoVal, { color: v < 0 ? t.down : t.text }]}>{v > 0 ? '+' : ''}{eok(v)}</Text>
                  </View>
                ))
              : null}
            <View style={s.infoRow}>
              <View style={s.legItem}><View style={[s.legDot, { backgroundColor: CUM_COLOR }]} /><Text style={[s.infoLabel, { color: t.sub }]}>누적 총액</Text></View>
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

      <SectionTitle>입출금 내역</SectionTitle>
      {groups.length === 0 ? (
        <Card><Text style={[s.empty, { color: t.sub }]}>아직 입출금 기록이 없어요.</Text></Card>
      ) : null}
      {groups.map((g) => (
        <Card key={g.year} style={{ paddingVertical: 4 }}>
          <Pressable onPress={() => toggleYear(g.year)} style={[s.yearHead, opened.has(g.year) && { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.line }]}>
            <Text style={[s.yearTitle, { color: t.text }]}><Text style={{ color: t.sub }}>{opened.has(g.year) ? '▾ ' : '▸ '}</Text>{g.year}년</Text>
            <Text style={[s.yearSum, { color: g.sum < 0 ? t.down : t.sub }]}>{g.items.length}건 · {g.sum > 0 ? '+' : ''}{eok(g.sum)}</Text>
          </Pressable>
          {opened.has(g.year) && g.items.map((x, i) => {
            const amt = Number(x.amount) || 0;
            const tr = x.transfer;
            const tag = tr
              ? (tr.role === 'to' ? `이전 받음 ← ${accName(tr.fromAccId ?? '', settings)}` : `이전 보냄 → ${accName(tr.toAccId ?? '', settings)}`)
              : amt < 0 ? '출금' : '입금';
            const trTotal = tr?.total && tr.total !== Math.abs(amt) ? tr.total : 0;
            return (
              <Pressable key={x.id ?? `${x.date}_${i}`} onPress={() => openTxn(x)} style={({ pressed }) => [s.txRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }, pressed && { opacity: 0.6 }]}>
                <View style={{ flex: 1, paddingRight: 10 }}>
                  <Text style={[s.txAcc, { color: t.text }]} numberOfLines={1}>{acc ? tag : accName(x.accId, settings)}</Text>
                  <Text style={[s.txMeta, { color: t.sub }]} numberOfLines={1}>
                    {x.date.slice(5).replace('-', '.')}{acc ? '' : ` · ${tag}`}
                  </Text>
                  {x.anse || tr || x.autoFromPlan ? (
                    <View style={s.badges}>
                      {x.anse ? <Text style={[s.badge, { color: '#92400e', backgroundColor: '#fef3c7' }]}>안세공 {x.anse < 0 ? '−' : ''}{eok(Math.abs(x.anse))}</Text> : null}
                      {tr ? <Text style={[s.badge, { color: '#3730a3', backgroundColor: '#eef2ff' }]}>계좌이전{tr.inherit?.length ? ' · 입금기록 계승' : ''}</Text> : null}
                      {trTotal ? <Text style={[s.badge, { color: t.sub, backgroundColor: t.chip }]}>총액 {eok(trTotal)}</Text> : null}
                      {x.autoFromPlan ? <Text style={[s.badge, { color: '#065f46', backgroundColor: '#ecfdf5' }]}>자동</Text> : null}
                    </View>
                  ) : null}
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
      <BulkTxnSheet visible={bulk} accIds={accIds} defaultAcc={acc} settings={settings} txns={allTxns}
        onClose={() => setBulk(false)} onSaved={() => { setBulk(false); reload(); }} />
      <TransferSheet visible={!!transfer} editId={transfer?.id ?? null} accIds={accIds} settings={settings} txns={allTxns}
        onClose={() => setTransfer(null)} onSaved={() => { setTransfer(null); reload(); }} />
    </ScrollView>
  );
}

const s = StyleSheet.create({
  label: { fontSize: 14 },
  big: { fontSize: 30, fontWeight: '800', marginTop: 6, fontVariant: ['tabular-nums'] },
  unit: { fontSize: 17, fontWeight: '600' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 10 },
  srcChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  srcChipText: { fontSize: 12.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  cardTitle: { fontSize: 16, fontWeight: '700', marginBottom: 14 },
  axis: { fontSize: 11, textAlign: 'center', fontVariant: ['tabular-nums'] },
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
  yearHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', paddingVertical: 10 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 10 },
  legItem: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  legDot: { width: 8, height: 8, borderRadius: 4 },
  legText: { fontSize: 12 },
  actions: { flexDirection: 'row', gap: 10, marginHorizontal: 16, marginBottom: 12 },
  action: { flex: 1, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 13, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  actionTitle: { fontSize: 15, fontWeight: '700' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 5 },
  badge: { fontSize: 11.5, fontWeight: '700', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden' },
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
