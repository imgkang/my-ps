// 기록 › 계좌 — 계좌기록(평가액 기록). 기록별 원금·기간손익·기간수익률은 서버 계산(/api/mypm/records)
import { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { LineChart } from '@/components/LineChart';
import { RecordEditor } from '@/components/RecordEditor';
import { Card, Centered, SectionTitle } from '@/components/ui';
import { accName } from '@/lib/accounts';
import { api, AuthError, type RecordsView, type RecRow } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { eok, pct, won } from '@/lib/format';
import { signColor, useTheme, type Theme } from '@/lib/theme';
import { usePortfolio } from '@/lib/usePortfolio';

const tap = () => Haptics.selectionAsync().catch(() => {});
const RANGES = [['all', '전체'], ['5y', '5년'], ['1y', '1년'], ['ytd', '올해']] as const;
type Range = (typeof RANGES)[number][0];
const signed = (n: number) => `${n > 0 ? '+' : n < 0 ? '−' : ''}${eok(Math.abs(n))}`;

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

function RecLine({ r, title, badge, bold, t }: { r: RecRow; title: string; badge?: boolean; bold?: boolean; t: Theme }) {
  return (
    <View style={s.row}>
      <View style={{ flex: 1.1 }}>
        <Text style={[bold ? s.yTitle : s.rTitle, { color: t.text }]}>{title}</Text>
        {badge ? <Text style={[s.badge, { color: t.accent, backgroundColor: t.accentSoft }]}>자동</Text> : null}
      </View>
      <View style={s.col}>
        <Text style={[s.num, { color: t.text }, bold && s.numBold]}>{eok(r.v)}</Text>
        <Text style={[s.sub, { color: t.sub }]}>원금 {eok(r.p)}</Text>
      </View>
      <View style={s.col}>
        <Text style={[s.num, { color: r.profit == null ? t.sub : signColor(t, r.profit) }, bold && s.numBold]}>{r.profit == null ? '-' : signed(r.profit)}</Text>
        <Text style={[s.sub, { color: r.rate == null ? t.sub : signColor(t, r.rate) }]}>{r.rate == null ? '-' : pct(r.rate, 1)}</Text>
      </View>
    </View>
  );
}

export default function Records() {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const { data, reload, loading } = usePortfolio();
  const [acc, setAcc] = useState<string | null>(null);
  const [view, setView] = useState<RecordsView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [range, setRange] = useState<Range>('all');
  const [mode, setMode] = useState<'all' | 'year'>('all');
  const [sel, setSel] = useState<number | null>(null);
  const [open, setOpen] = useState<Set<number>>(new Set());
  const [editor, setEditor] = useState<{ rec: RecRow | null } | null>(null); // 기록 추가·수정 시트
  const dataVersion = data?.derived.dataVersion;

  useEffect(() => {
    if (!token) return;
    let alive = true;
    setErr(null);
    api.records(token, acc).then((v) => { if (alive) { setView(v); setSel(null); } }).catch(async (e) => {
      if (e instanceof AuthError) { await signOut(); return; }
      if (alive) setErr(e instanceof Error ? e.message : '불러오기 실패');
    });
    return () => { alive = false; };
  }, [token, acc, dataVersion, signOut]);

  const pts = useMemo(() => {
    const recs = view?.records ?? [];
    const now = new Date();
    const cut = range === 'all' ? '' : range === 'ytd' ? `${now.getFullYear()}-01-01`
      : `${now.getFullYear() - (range === '5y' ? 5 : 1)}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
    return recs.filter((r) => r.date >= cut);
  }, [view, range]);

  if (!data || !view) return <Centered loading={!err} message={err ?? ''} />;

  const settings = data.settings;
  const d = data.derived.data;
  const cur = acc ? d?.accounts[acc] : d?.totals ? { value: d.totals.totalValue, principal: d.totals.totalPrincipal, xirr: d.totals.xirr } : null;
  const profit = (cur?.value ?? 0) - (cur?.principal ?? 0);
  const i = pts.length ? Math.min(sel ?? pts.length - 1, pts.length - 1) : 0;
  const p = pts[i];
  const accIds = Object.keys(d?.accounts ?? {});
  const thisYear = new Date().getFullYear();

  return (
    <ScrollView
      style={{ backgroundColor: t.bg }}
      contentContainerStyle={{ paddingTop: 4, paddingBottom: 120 }}
      refreshControl={<RefreshControl refreshing={loading} onRefresh={() => { tap(); reload(); }} tintColor={t.accent} />}
    >
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.filters}>
        {[null, ...accIds].map((id) => {
          const on = id === acc;
          return (
            <Pressable key={id ?? 'all'} onPress={() => { tap(); setAcc(id); }}
              style={[s.filter, { backgroundColor: on ? t.accent : t.card, borderColor: on ? t.accent : t.line }]}>
              <Text style={[s.filterText, { color: on ? '#fff' : t.text }]}>{id ? accName(id, settings) : '전체'}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <Card>
        <Text style={[s.label, { color: t.sub }]}>{acc ? accName(acc, settings) : '전체 계좌'} · 현재 평가액</Text>
        <Text style={[s.big, { color: t.text }]}>{won(cur?.value ?? 0)}<Text style={[s.unit, { color: t.sub }]}> 원</Text></Text>
        <View style={s.heroRow}>
          <View style={{ flex: 1 }}><Text style={[s.k, { color: t.sub }]}>원금</Text><Text style={[s.v, { color: t.text }]}>{eok(cur?.principal ?? 0)}</Text></View>
          <View style={{ flex: 1 }}><Text style={[s.k, { color: t.sub }]}>손익</Text><Text style={[s.v, { color: signColor(t, profit) }]}>{signed(profit)}</Text></View>
          <View style={{ flex: 1 }}><Text style={[s.k, { color: t.sub }]}>연환산(XIRR)</Text><Text style={[s.v, { color: signColor(t, cur?.xirr ?? 0) }]}>{cur?.xirr == null ? '-' : pct(cur.xirr * 100, 2)}</Text></View>
        </View>
      </Card>

      {view.records.length ? (
        <Card>
          <View style={s.chartHead}>
            <Text style={[s.cardTitle, { color: t.text }]}>평가액·원금 추이</Text>
            <Pills items={RANGES} value={range} onChange={(k) => { setRange(k); setSel(null); }} t={t} />
          </View>
          {pts.length ? (
            <>
              <LineChart xs={pts.map((r) => Date.parse(r.date))} selected={i} onSelect={setSel}
                series={[{ values: pts.map((r) => r.v), color: t.accent }, { values: pts.map((r) => r.p), color: t.sub, dashed: true, width: 2 }]} />
              <View style={s.legend}>
                <View style={[s.dot, { backgroundColor: t.accent }]} /><Text style={[s.legendText, { color: t.sub }]}>평가액</Text>
                <View style={[s.dot, { backgroundColor: t.sub, marginLeft: 12 }]} /><Text style={[s.legendText, { color: t.sub }]}>원금</Text>
              </View>
              {/* 선택 시점 값 — 그래프 카드 안 */}
              <View style={[s.info, { backgroundColor: t.chip }]}>
                <View style={s.infoRow}>
                  <Text style={[s.infoTitle, { color: t.text }]}>{p.label}{p.auto ? ' · 자동기록' : ''}</Text>
                  <Text style={[s.infoTitle, { color: t.text }]}>{eok(p.v)}</Text>
                </View>
                <View style={s.infoRow}><Text style={[s.infoK, { color: t.sub }]}>원금</Text><Text style={[s.infoV, { color: t.text }]}>{eok(p.p)}</Text></View>
                <View style={s.infoRow}><Text style={[s.infoK, { color: t.sub }]}>누적 손익</Text><Text style={[s.infoV, { color: signColor(t, p.v - p.p) }]}>{signed(p.v - p.p)}</Text></View>
                <View style={s.infoRow}>
                  <Text style={[s.infoK, { color: t.sub }]}>직전 기록 대비</Text>
                  <Text style={[s.infoV, { color: p.profit == null ? t.sub : signColor(t, p.profit) }]}>{p.profit == null ? '-' : `${signed(p.profit)} (${pct(p.rate, 1)})`}</Text>
                </View>
              </View>
            </>
          ) : <Text style={[s.empty, { color: t.sub }]}>이 기간의 기록이 없어요</Text>}
        </Card>
      ) : null}

      <SectionTitle right={
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Pills items={[['all', '전체'], ['year', '연도별']] as const} value={mode} onChange={setMode} t={t} />
          <Pressable onPress={() => { tap(); setEditor({ rec: null }); }} hitSlop={8} style={[s.addBtn, { backgroundColor: t.accent }]}>
            <Text style={s.addText}>＋ 추가</Text>
          </Pressable>
        </View>
      }>기록</SectionTitle>
      {view.records.length === 0 ? <Card><Text style={[s.empty, { color: t.sub }]}>아직 기록이 없어요.</Text></Card> : null}
      {mode === 'year' ? (
        view.years.length ? (
          <Card style={{ paddingVertical: 4 }}>
            {view.years.slice().reverse().map((y, k) => (
              <View key={y.year} style={k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }}>
                <RecLine r={y} title={`${y.year}년`} bold t={t} />
              </View>
            ))}
          </Card>
        ) : null
      ) : (
        view.years.slice().reverse().map((y) => {
          const recs = view.records.filter((r) => r.year === y.year).reverse();
          const expanded = open.has(y.year) || y.year === thisYear;
          return (
            <Card key={y.year} style={{ paddingVertical: 4 }}>
              <Pressable onPress={() => { tap(); setOpen((o) => { const n = new Set(o); n.has(y.year) ? n.delete(y.year) : n.add(y.year); return n; }); }}>
                <RecLine r={y} title={`${expanded ? '▾' : '▸'} ${y.year}년`} bold t={t} />
              </Pressable>
              {expanded ? recs.map((r) => (
                <Pressable key={r.id} onPress={() => { tap(); setEditor({ rec: r }); }}
                  style={({ pressed }) => [{ borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }, pressed && { opacity: 0.6 }]}>
                  <RecLine r={r} title={r.label.slice(5)} badge={r.auto} t={t} />
                </Pressable>
              )) : null}
            </Card>
          );
        })
      )}
      <Text style={[s.foot, { color: t.sub }]}>손익·수익률은 직전 기록(연도별은 직전 해 마지막 기록) 대비예요. 기록을 누르면 수정할 수 있어요.</Text>

      <RecordEditor
        visible={!!editor}
        rec={editor?.rec ?? null}
        accIds={accIds}
        current={Object.fromEntries(accIds.map((id) => [id, d?.accounts[id]?.value ?? 0]))}
        settings={settings}
        onClose={() => setEditor(null)}
        onSaved={() => { setEditor(null); reload(); }}
      />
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
  heroRow: { flexDirection: 'row', marginTop: 14, gap: 8 },
  k: { fontSize: 13 },
  v: { fontSize: 16, fontWeight: '700', marginTop: 3, fontVariant: ['tabular-nums'] },
  chartHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12, gap: 8 },
  cardTitle: { fontSize: 16, fontWeight: '700' },
  pills: { flexDirection: 'row', borderRadius: 10, padding: 2 },
  pill: { borderRadius: 8, paddingHorizontal: 9, paddingVertical: 5 },
  pillText: { fontSize: 12.5, fontWeight: '700' },
  legend: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginTop: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, marginRight: 5 },
  legendText: { fontSize: 12.5 },
  info: { borderRadius: 12, padding: 12, marginTop: 12, gap: 6 },
  infoRow: { flexDirection: 'row', justifyContent: 'space-between' },
  infoTitle: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  infoK: { fontSize: 13.5 },
  infoV: { fontSize: 13.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 11, gap: 8 },
  yTitle: { fontSize: 15.5, fontWeight: '700' },
  rTitle: { fontSize: 14.5, fontWeight: '500', fontVariant: ['tabular-nums'] },
  badge: { alignSelf: 'flex-start', fontSize: 11, fontWeight: '700', borderRadius: 6, paddingHorizontal: 5, paddingVertical: 1, marginTop: 3, overflow: 'hidden' },
  col: { flex: 1, alignItems: 'flex-end' },
  num: { fontSize: 14.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  numBold: { fontWeight: '800' },
  sub: { fontSize: 12.5, marginTop: 2, fontVariant: ['tabular-nums'] },
  empty: { textAlign: 'center', paddingVertical: 12, fontSize: 15 },
  addBtn: { borderRadius: 999, paddingHorizontal: 11, paddingVertical: 6 },
  addText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  foot: { fontSize: 12.5, marginHorizontal: 20, marginTop: 4 },
});
