// 계획 › 인출기록 — 인출계획의 계좌별 인출을 매월 정해진 날에 확정하는 기록 (웹 인출기록과는 별개로 새로 만든 화면)
//   달별 계획(그해 계좌별 계획 인출 ÷ 12)·확정 상태·합계는 서버(/api/mypm/wdrec, compute/wdrec.ts)가 만든다.
//   확정: 계획대로 한 번에, 또는 계좌별 금액을 바꿔서 — POST /api/mypm/wdplan op recConfirm/recDelete/recDay
//   확정한 실제 인출액은 서버 인출 시뮬레이션에 들어가 인출계획 표의 계좌 잔액과 이후 계획에 반영된다.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { Card, Centered, SectionTitle } from '@/components/ui';
import { Alert } from '@/lib/alert';
import { api, AuthError, type WdEdit, type WdRecMonth, type WdRecView, type WdRecYear } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useTheme, type Theme } from '@/lib/theme';
import { usePortfolio } from '@/lib/usePortfolio';

const tap = () => { Haptics.selectionAsync().catch(() => {}); };
const AMBER = '#d97706';

// 원 → 「1억 2,340만」「340만」
function won(v: number, sign = false): string {
  const man = Math.round(v / 10000);
  const neg = man < 0, a = Math.abs(man);
  const eok = Math.floor(a / 10000), rest = a % 10000;
  const body = eok > 0 ? `${eok}억${rest ? ` ${rest.toLocaleString('ko-KR')}만` : ''}` : `${rest.toLocaleString('ko-KR')}만`;
  return (neg ? '−' : sign && man > 0 ? '+' : '') + body;
}
const mdOf = (date: string) => `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`;
const ymLabel = (ym: string) => `${ym.slice(0, 4)}년 ${Number(ym.slice(5, 7))}월`;

export default function WdRecords() {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const { data, reload } = usePortfolio();
  const [v, setV] = useState<WdRecView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);
  const [selY, setSelY] = useState<number | null>(null);
  const [sheet, setSheet] = useState<WdRecMonth | null>(null);
  const [dayPick, setDayPick] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [allDue, setAllDue] = useState(false);
  const seq = useRef(0);
  const dataVersion = data?.derived.dataVersion;

  const load = useCallback(async () => {
    if (!token) return;
    const my = ++seq.current;
    setErr(null);
    try { const x = await api.wdRec(token); if (my === seq.current) setV(x); }
    catch (e) {
      if (my !== seq.current) return;
      if (e instanceof AuthError) { await signOut(); return; }
      setErr(e instanceof Error ? e.message : '불러오기 실패');
    }
  }, [token, signOut]);
  useEffect(() => { load(); }, [load, dataVersion]);
  const onPull = async () => { tap(); setPulling(true); try { await Promise.all([load(), reload()]); } finally { setPulling(false); } };

  const edit = async (e: WdEdit, key: string) => {
    if (!token) return false;
    setBusy(key);
    try { await api.editWd(token, e); await load(); reload(); return true; }
    catch (x) {
      if (x instanceof AuthError) { await signOut(); return false; }
      Alert.alert('저장하지 못했어요', x instanceof Error ? x.message : '잠시 후 다시 시도해 주세요');
      return false;
    } finally { setBusy(null); }
  };
  const toMan = (o: Record<string, number>) => Object.fromEntries(Object.entries(o).map(([k, w]) => [k, Math.round(w / 10000)]));
  const confirmPlan = (mo: WdRecMonth) => { Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {}); return edit({ op: 'recConfirm', ym: mo.ym, acc: toMan(mo.plan) }, mo.ym); };

  const years = v?.years ?? [];
  const year: WdRecYear | null = useMemo(() => {
    if (!years.length) return null;
    return years.find((y) => y.y === selY) ?? years[years.length - 1];
  }, [years, selY]);
  const monthBy = useMemo(() => new Map(years.flatMap((y) => y.months.map((m) => [m.ym, m] as const))), [years]);

  if (!v) return err ? <Centered message={err} action="다시 시도" onAction={load} /> : <Centered loading />;
  if (!v.ready) return <Centered message={v.message || '인출계획을 먼저 만들어 주세요.'} />;

  const accName = new Map(v.accounts.map((a) => [a.id, a]));
  const dueMonths = v.due.map((ym) => monthBy.get(ym)).filter((x): x is WdRecMonth => !!x).reverse();   // 최근 달 먼저
  const diffAll = v.total.act - v.total.planDone;
  const maxYear = Math.max(1, ...years.map((y) => Math.max(y.planYear, y.actYear)));

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={{ paddingTop: 4, paddingBottom: 120, maxWidth: 720, width: '100%', alignSelf: 'center' }}
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={t.accent} />}>

      {/* 총 인출 */}
      <Card style={{ marginHorizontal: 16, marginTop: 8 }}>
        <View style={s.rowBetween}>
          <Text style={[s.cap, { color: t.sub }]}>지금까지 인출한 돈</Text>
          <Pressable onPress={() => { tap(); setDayPick(true); }} hitSlop={8} style={[s.dayChip, { backgroundColor: t.chip }]}>
            <Text style={[s.dayChipT, { color: t.text }]}>매월 {v.day}일 인출 ›</Text>
          </Pressable>
        </View>
        <Text style={[s.big, { color: t.text }]}>{won(v.total.act)}<Text style={[s.bigU, { color: t.sub }]}>원</Text></Text>
        <Text style={[s.sub, { color: t.sub }]}>
          {v.total.months > 0 ? `${ymLabel(v.total.firstYm || '')}부터 ${v.total.months}개월 확정` : v.startYear > v.currentYear ? `${v.startYear}년부터 인출을 시작해요` : '아직 확정한 달이 없어요'}
        </Text>
        {v.total.months > 0 ? (
          <View style={[s.vsRow, { borderTopColor: t.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={[s.cap, { color: t.sub }]}>같은 기간 계획</Text>
              <Text style={[s.mid, { color: t.text }]}>{won(v.total.planDone)}</Text>
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[s.cap, { color: t.sub }]}>계획 대비</Text>
              <Text style={[s.mid, { color: diffAll > 0 ? t.up : diffAll < 0 ? t.down : t.text }]}>{diffAll === 0 ? '계획대로' : `${won(diffAll, true)} ${diffAll > 0 ? '더' : '덜'}`}</Text>
            </View>
          </View>
        ) : null}
      </Card>

      {/* 확정할 달 */}
      {dueMonths.length ? (
        <>
          <SectionTitle right={dueMonths.length > 1 ? (
            <Pressable disabled={!!busy} onPress={() => {
              tap();
              Alert.alert('모두 계획대로 확정', `${dueMonths.length}개월을 계획 금액 그대로 확정할까요?`, [{ text: '취소', style: 'cancel' }, { text: '확정', onPress: async () => {
                setAllDue(true);
                try { for (const mo of [...dueMonths].reverse()) { if (!(await edit({ op: 'recConfirm', ym: mo.ym, acc: toMan(mo.plan) }, mo.ym))) break; } }
                finally { setAllDue(false); }
              } }]);
            }} hitSlop={8}>
              {allDue ? <ActivityIndicator color={t.accent} /> : <Text style={[s.link, { color: t.accent }]}>모두 계획대로</Text>}
            </Pressable>
          ) : undefined}>확정할 달 {dueMonths.length}</SectionTitle>
          <View style={{ marginHorizontal: 16, gap: 8 }}>
            {dueMonths.slice(0, 3).map((mo) => (
              <View key={mo.ym} style={[s.dueCard, { backgroundColor: t.card, borderColor: AMBER }]}>
                <View style={s.rowBetween}>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.dueT, { color: t.text }]}>{ymLabel(mo.ym)} <Text style={{ color: t.sub, fontWeight: '500' }}>· {mdOf(mo.date)}</Text></Text>
                    <Text style={[s.sub, { color: t.sub, marginTop: 2 }]}>계획 {won(mo.planTotal)}원 · {Object.keys(mo.plan).map((id) => accName.get(id)?.name || id).join(', ') || '인출 없음'}</Text>
                  </View>
                </View>
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 10 }}>
                  <Pressable disabled={!!busy} onPress={() => confirmPlan(mo)} style={[s.btn, { flex: 1, backgroundColor: t.accent }]}>
                    {busy === mo.ym ? <ActivityIndicator color="#fff" /> : <Text style={[s.btnT, { color: '#fff' }]}>계획대로 확정</Text>}
                  </Pressable>
                  <Pressable disabled={!!busy} onPress={() => { tap(); setSheet(mo); }} style={[s.btn, { flex: 1, borderWidth: 1, borderColor: t.line, backgroundColor: t.card }]}>
                    <Text style={[s.btnT, { color: t.text }]}>금액 바꿔 확정</Text>
                  </Pressable>
                </View>
              </View>
            ))}
            {dueMonths.length > 3 ? <Text style={[s.sub, { color: t.sub, textAlign: 'center' }]}>그 전 {dueMonths.length - 3}개월은 아래 월별 목록에서 확정할 수 있어요</Text> : null}
          </View>
        </>
      ) : v.next ? (
        <Card style={{ marginHorizontal: 16, marginTop: 12 }}>
          <Text style={[s.cap, { color: t.sub }]}>다음 인출</Text>
          <Text style={[s.mid, { color: t.text, marginTop: 2 }]}>{ymLabel(v.next.ym)} {Number(v.next.date.slice(8, 10))}일 · 계획 {won(v.next.planTotal)}원</Text>
          <Text style={[s.sub, { color: t.sub, marginTop: 2 }]}>인출일이 되면 여기서 확정해요</Text>
        </Card>
      ) : null}

      {years.length ? (
        <>
          {/* 해마다 */}
          <SectionTitle>해마다 인출</SectionTitle>
          <Card style={{ marginHorizontal: 16, paddingVertical: 6 }}>
            {years.map((y) => {
              const on = year?.y === y.y;
              const d = y.actYear - y.planDone;
              return (
                <Pressable key={y.y} onPress={() => { tap(); setSelY(y.y); }} style={[s.yRow, on && { backgroundColor: t.accentSoft }]}>
                  <View style={s.rowBetween}>
                    <Text style={[s.yLabel, { color: t.text }]}>{y.y}년{y.myAge ? <Text style={{ color: t.sub, fontWeight: '500' }}> · {y.myAge}세</Text> : null}</Text>
                    <Text style={[s.yAmt, { color: t.text }]}>{won(y.actYear)}<Text style={{ color: t.sub, fontWeight: '500' }}> / 계획 {won(y.planYear)}</Text></Text>
                  </View>
                  <View style={[s.track, { backgroundColor: t.chip }]}>
                    <View style={[s.barPlan, { width: `${(y.planYear / maxYear) * 100}%`, borderColor: t.sub }]} />
                    <View style={[s.barAct, { width: `${(y.actYear / maxYear) * 100}%`, backgroundColor: t.accent }]} />
                  </View>
                  <Text style={[s.tiny, { color: t.sub }]}>
                    {y.done}/12개월 확정{y.done ? ` · 계획 대비 ${d === 0 ? '같음' : won(d, true)}` : ''}
                  </Text>
                </Pressable>
              );
            })}
            <View style={[s.legend, { borderTopColor: t.line }]}>
              <View style={[s.lgBox, { backgroundColor: t.accent }]} /><Text style={[s.tiny, { color: t.sub }]}>실제 인출</Text>
              <View style={[s.lgBox, { borderWidth: 1, borderColor: t.sub, borderStyle: 'dashed', marginLeft: 12 }]} /><Text style={[s.tiny, { color: t.sub }]}>1년 계획</Text>
            </View>
          </Card>

          {year ? <YearDetail t={t} year={year} years={years} accName={accName} busy={busy} onSel={setSelY} onOpen={(m) => { tap(); setSheet(m); }} onPlan={confirmPlan} /> : null}
        </>
      ) : null}

      <Text style={[s.note, { color: t.sub }]}>확정한 실제 인출액은 인출계획의 계좌 잔액과 그 뒤 계획에 바로 반영돼요. 확정하지 않은 달은 계획대로 꺼낸다고 보고 계산해요.</Text>

      {sheet ? <MonthSheet t={t} mo={sheet} v={v} onClose={() => setSheet(null)}
        onSave={async (acc) => { if (await edit({ op: 'recConfirm', ym: sheet.ym, acc }, 'sheet')) setSheet(null); }}
        onDelete={async () => { if (await edit({ op: 'recDelete', ym: sheet.ym }, 'sheet')) setSheet(null); }} busy={busy === 'sheet'} /> : null}
      <DayPicker t={t} visible={dayPick} day={v.day} onClose={() => setDayPick(false)} onPick={async (d) => { setDayPick(false); if (d !== v.day) await edit({ op: 'recDay', day: d }, 'day'); }} />
    </ScrollView>
  );
}

// 선택한 해: 월별 막대 + 월 목록 + 계좌별
function YearDetail({ t, year, years, accName, busy, onSel, onOpen, onPlan }: {
  t: Theme; year: WdRecYear; years: WdRecYear[]; accName: Map<string, { name: string; color: string }>; busy: string | null;
  onSel: (y: number) => void; onOpen: (m: WdRecMonth) => void; onPlan: (m: WdRecMonth) => void;
}) {
  const i = years.findIndex((y) => y.y === year.y);
  const maxM = Math.max(1, ...year.months.map((m) => Math.max(m.planTotal, m.actTotal)));
  const H = 96;
  // 계좌별 (확정한 달 기준)
  const accRows = useMemo(() => {
    const act: Record<string, number> = {}, plan: Record<string, number> = {};
    for (const m of year.months) {
      if (m.status !== 'done') continue;
      for (const [id, w] of Object.entries(m.act || {})) act[id] = (act[id] || 0) + w;
      for (const [id, w] of Object.entries(m.plan)) plan[id] = (plan[id] || 0) + w;
    }
    return [...new Set([...Object.keys(plan), ...Object.keys(act)])].map((id) => ({ id, act: act[id] || 0, plan: plan[id] || 0 }));
  }, [year]);
  return (
    <>
      <SectionTitle right={
        <View style={{ flexDirection: 'row', gap: 4 }}>
          <Pressable disabled={i <= 0} onPress={() => { tap(); onSel(years[i - 1].y); }} hitSlop={8} style={[s.arrow, { opacity: i <= 0 ? 0.3 : 1 }]}><Text style={[s.arrowT, { color: t.text }]}>‹</Text></Pressable>
          <Pressable disabled={i >= years.length - 1} onPress={() => { tap(); onSel(years[i + 1].y); }} hitSlop={8} style={[s.arrow, { opacity: i >= years.length - 1 ? 0.3 : 1 }]}><Text style={[s.arrowT, { color: t.text }]}>›</Text></Pressable>
        </View>
      }>{year.y}년 월별</SectionTitle>
      <Card style={{ marginHorizontal: 16 }}>
        <View style={s.rowBetween}>
          <View><Text style={[s.cap, { color: t.sub }]}>실제 인출</Text><Text style={[s.mid, { color: t.text }]}>{won(year.actYear)}</Text></View>
          <View><Text style={[s.cap, { color: t.sub }]}>확정한 달 계획</Text><Text style={[s.mid, { color: t.text }]}>{won(year.planDone)}</Text></View>
          <View style={{ alignItems: 'flex-end' }}><Text style={[s.cap, { color: t.sub }]}>확정</Text><Text style={[s.mid, { color: t.text }]}>{year.done}/12</Text></View>
        </View>
        {/* 월별 막대: 실제(진한 색)·계획(점선 테두리) */}
        <View style={[s.chart, { height: H + 18 }]}>
          {year.months.map((m) => {
            const ph = (m.planTotal / maxM) * H, ah = (m.actTotal / maxM) * H;
            const col = m.status === 'done' ? (m.actTotal > m.planTotal + 5000 ? t.up : m.actTotal < m.planTotal - 5000 ? t.down : t.accent) : 'transparent';
            return (
              <Pressable key={m.m} onPress={() => (m.status === 'future' ? null : onOpen(m))} style={s.col}>
                <View style={{ height: H, justifyContent: 'flex-end', alignItems: 'center', width: '100%' }}>
                  <View style={[s.mPlan, { height: Math.max(2, ph), borderColor: m.status === 'due' ? AMBER : t.sub, opacity: m.status === 'future' ? 0.45 : 1 }]} />
                  {m.status === 'done' ? <View style={[s.mAct, { height: Math.max(2, ah), backgroundColor: col }]} /> : null}
                </View>
                <Text style={[s.mLbl, { color: m.status === 'due' ? AMBER : t.sub, fontWeight: m.status === 'due' ? '800' : '500' }]}>{m.m}</Text>
              </Pressable>
            );
          })}
        </View>
        <View style={s.legendIn}>
          <View style={[s.lgBox, { backgroundColor: t.accent }]} /><Text style={[s.tiny, { color: t.sub }]}>계획대로</Text>
          <View style={[s.lgBox, { backgroundColor: t.up, marginLeft: 10 }]} /><Text style={[s.tiny, { color: t.sub }]}>더 인출</Text>
          <View style={[s.lgBox, { backgroundColor: t.down, marginLeft: 10 }]} /><Text style={[s.tiny, { color: t.sub }]}>덜 인출</Text>
          <View style={[s.lgBox, { borderWidth: 1, borderColor: t.sub, borderStyle: 'dashed', marginLeft: 10 }]} /><Text style={[s.tiny, { color: t.sub }]}>계획</Text>
        </View>
      </Card>

      <Card style={{ marginHorizontal: 16, marginTop: 10, paddingVertical: 4 }}>
        {[...year.months].reverse().map((m, k) => {
          const d = m.actTotal - m.planTotal;
          return (
            <Pressable key={m.m} disabled={m.status === 'future'} onPress={() => onOpen(m)} style={[s.mRow, k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
              <View style={{ width: 74 }}>
                <Text style={[s.mName, { color: m.status === 'future' ? t.sub : t.text }]}>{m.m}월</Text>
                <Text style={[s.tiny, { color: t.sub }]}>{mdOf(m.date)}</Text>
              </View>
              {m.status === 'done' ? (
                <>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.mAmt, { color: t.text }]}>{won(m.actTotal)}</Text>
                    <Text style={[s.tiny, { color: Math.abs(d) < 5000 ? t.sub : d > 0 ? t.up : t.down }]}>{Math.abs(d) < 5000 ? '계획대로' : `계획 ${won(m.planTotal)} · ${won(d, true)}`}</Text>
                  </View>
                  <Text style={[s.ok, { color: t.accent }]}>확정 ›</Text>
                </>
              ) : m.status === 'due' ? (
                <>
                  <View style={{ flex: 1 }}>
                    <Text style={[s.mAmt, { color: t.sub }]}>{won(m.planTotal)}</Text>
                    <Text style={[s.tiny, { color: AMBER, fontWeight: '700' }]}>확정 대기</Text>
                  </View>
                  <Pressable disabled={!!busy} onPress={() => onPlan(m)} hitSlop={6} style={[s.miniBtn, { backgroundColor: t.accent }]}>
                    {busy === m.ym ? <ActivityIndicator color="#fff" size="small" /> : <Text style={s.miniBtnT}>계획대로</Text>}
                  </Pressable>
                </>
              ) : (
                <View style={{ flex: 1 }}>
                  <Text style={[s.mAmt, { color: t.sub, opacity: 0.7 }]}>{won(m.planTotal)}</Text>
                  <Text style={[s.tiny, { color: t.sub }]}>예정</Text>
                </View>
              )}
            </Pressable>
          );
        })}
      </Card>

      {accRows.length ? (
        <>
          <SectionTitle>{year.y}년 계좌별 (확정한 달)</SectionTitle>
          <Card style={{ marginHorizontal: 16, paddingVertical: 4 }}>
            {accRows.map((r, k) => {
              const a = accName.get(r.id);
              const d = r.act - r.plan;
              return (
                <View key={r.id} style={[s.mRow, k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                  <View style={[s.dot, { backgroundColor: a?.color || t.sub }]} />
                  <Text style={[s.mName, { color: t.text, flex: 1 }]} numberOfLines={1}>{a?.name || r.id}</Text>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={[s.mAmt, { color: t.text }]}>{won(r.act)}</Text>
                    <Text style={[s.tiny, { color: Math.abs(d) < 5000 ? t.sub : d > 0 ? t.up : t.down }]}>계획 {won(r.plan)}{Math.abs(d) < 5000 ? '' : ` · ${won(d, true)}`}</Text>
                  </View>
                </View>
              );
            })}
          </Card>
        </>
      ) : null}
    </>
  );
}

// 한 달 확정·수정 창: 계좌별 실제 인출액(만원)
function MonthSheet({ t, mo, v, onClose, onSave, onDelete, busy }: {
  t: Theme; mo: WdRecMonth; v: WdRecView; onClose: () => void; onSave: (acc: Record<string, number>) => void; onDelete: () => void; busy: boolean;
}) {
  const ids = useMemo(() => {
    const set = new Set([...Object.keys(mo.plan), ...Object.keys(mo.act || {})]);
    return [...v.accounts.map((a) => a.id).filter((id) => set.has(id)), ...[...set].filter((id) => !v.accounts.some((a) => a.id === id))];
  }, [mo, v.accounts]);
  const [vals, setVals] = useState<Record<string, string>>(() => Object.fromEntries(ids.map((id) => [id, String(Math.round(((mo.act ? mo.act[id] : mo.plan[id]) || 0) / 10000))])));
  const fill = () => { tap(); setVals(Object.fromEntries(ids.map((id) => [id, String(Math.round((mo.plan[id] || 0) / 10000))]))); };
  const total = ids.reduce((a, id) => a + (Number(vals[id]) || 0), 0);
  const planT = Math.round(mo.planTotal / 10000);
  const save = () => {
    const acc = Object.fromEntries(ids.map((id) => [id, Number(vals[id]) || 0]));
    onSave(acc);
  };
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.sub }]}>취소</Text></Pressable>
          <Text style={[s.headTitle, { color: t.text }]}>{ymLabel(mo.ym)} 인출</Text>
          <Pressable onPress={save} disabled={busy} hitSlop={10}>{busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.headBtn, { color: t.accent, fontWeight: '700', textAlign: 'right' }]}>확정</Text>}</Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 640, width: '100%', alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
          <Text style={[s.sub, { color: t.sub }]}>인출일 {mdOf(mo.date)}{mo.status === 'done' ? ' · 확정함' : ''} · 각 계좌에서 실제로 꺼낸 금액(세전)을 적어요</Text>
          <View style={[s.sheetCard, { backgroundColor: t.card }]}>
            {ids.map((id, k) => {
              const a = v.accounts.find((x) => x.id === id);
              return (
                <View key={id} style={[s.inRow, k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                  <View style={[s.dot, { backgroundColor: a?.color || t.sub }]} />
                  <View style={{ flex: 1 }}>
                    <Text style={[s.mName, { color: t.text }]} numberOfLines={1}>{a?.name || id}</Text>
                    <Text style={[s.tiny, { color: t.sub }]}>계획 {won(mo.plan[id] || 0)}</Text>
                  </View>
                  <TextInput value={vals[id] ?? ''} onChangeText={(x) => setVals((o) => ({ ...o, [id]: x.replace(/[^0-9]/g, '').slice(0, 7) }))} keyboardType="number-pad"
                    style={[s.input, { borderColor: t.line, color: t.text, backgroundColor: t.bg }]} />
                  <Text style={[s.unit, { color: t.sub }]}>만원</Text>
                </View>
              );
            })}
            {!ids.length ? <Text style={[s.sub, { color: t.sub, padding: 14 }]}>이 달은 계획된 인출이 없어요</Text> : null}
          </View>
          <View style={s.rowBetween}>
            <Text style={[s.mid, { color: t.text }]}>합계 {total.toLocaleString('ko-KR')}만원</Text>
            <Text style={[s.sub, { color: total === planT ? t.sub : total > planT ? t.up : t.down }]}>
              {total === planT ? '계획대로' : `계획 ${planT.toLocaleString('ko-KR')}만 · ${total > planT ? '+' : '−'}${Math.abs(total - planT).toLocaleString('ko-KR')}만`}
            </Text>
          </View>
          <Pressable onPress={fill} style={[s.btn, { borderWidth: 1, borderColor: t.line, backgroundColor: t.card }]}>
            <Text style={[s.btnT, { color: t.text }]}>계획 금액으로 채우기</Text>
          </Pressable>
          {mo.status === 'done' ? (
            <Pressable disabled={busy} onPress={() => Alert.alert('확정 취소', `${ymLabel(mo.ym)} 기록을 지울까요? 그 달은 다시 계획대로 계산해요.`, [{ text: '닫기', style: 'cancel' }, { text: '확정 취소', style: 'destructive', onPress: onDelete }])}
              style={[s.btn, { borderWidth: 1, borderColor: '#fca5a5', backgroundColor: t.card }]}>
              <Text style={[s.btnT, { color: '#dc2626' }]}>확정 취소</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function DayPicker({ t, visible, day, onClose, onPick }: { t: Theme; visible: boolean; day: number; onClose: () => void; onPick: (d: number) => void }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={s.backdrop} onPress={onClose}>
        <Pressable style={[s.dayBox, { backgroundColor: t.card }]} onPress={() => {}}>
          <Text style={[s.mid, { color: t.text, marginBottom: 4 }]}>매월 인출일</Text>
          <Text style={[s.sub, { color: t.sub, marginBottom: 10 }]}>이 날이 지나면 그 달을 확정할 수 있어요</Text>
          <View style={s.dayGrid}>
            {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
              <Pressable key={d} onPress={() => { tap(); onPick(d); }} style={[s.dayCell, { backgroundColor: d === day ? t.accent : t.chip }]}>
                <Text style={{ color: d === day ? '#fff' : t.text, fontWeight: '700', fontSize: 14 }}>{d}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const s = StyleSheet.create({
  rowBetween: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  cap: { fontSize: 12.5 },
  big: { fontSize: 34, fontWeight: '800', marginTop: 4, fontVariant: ['tabular-nums'] },
  bigU: { fontSize: 18, fontWeight: '600' },
  mid: { fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  sub: { fontSize: 13, lineHeight: 18 },
  tiny: { fontSize: 11.5, marginTop: 1 },
  note: { fontSize: 12, lineHeight: 17, marginHorizontal: 20, marginTop: 16 },
  link: { fontSize: 14, fontWeight: '700' },
  dayChip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  dayChipT: { fontSize: 12.5, fontWeight: '700' },
  vsRow: { flexDirection: 'row', marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  dueCard: { borderRadius: 14, borderWidth: 1.5, padding: 14 },
  dueT: { fontSize: 16, fontWeight: '800' },
  btn: { borderRadius: 12, paddingVertical: 12, alignItems: 'center', justifyContent: 'center', minHeight: 44 },
  btnT: { fontSize: 15, fontWeight: '800' },
  yRow: { borderRadius: 10, paddingHorizontal: 8, paddingVertical: 8, marginHorizontal: -6 },
  yLabel: { fontSize: 15, fontWeight: '800' },
  yAmt: { fontSize: 13.5, fontWeight: '700', fontVariant: ['tabular-nums'] },
  track: { height: 12, borderRadius: 6, marginTop: 6, overflow: 'hidden' },
  barPlan: { position: 'absolute', left: 0, top: 0, bottom: 0, borderWidth: 1, borderStyle: 'dashed', borderRadius: 6 },
  barAct: { position: 'absolute', left: 0, top: 0, bottom: 0, borderRadius: 6 },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 4, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, marginTop: 4, paddingHorizontal: 2 },
  legendIn: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 6, flexWrap: 'wrap' },
  lgBox: { width: 10, height: 10, borderRadius: 3 },
  arrow: { width: 32, height: 28, alignItems: 'center', justifyContent: 'center' },
  arrowT: { fontSize: 22, fontWeight: '700' },
  chart: { flexDirection: 'row', alignItems: 'flex-end', marginTop: 14, gap: 4 },
  col: { flex: 1, alignItems: 'center' },
  mPlan: { position: 'absolute', bottom: 0, width: '80%', borderWidth: 1, borderStyle: 'dashed', borderRadius: 4 },
  mAct: { width: '58%', borderRadius: 4 },
  mLbl: { fontSize: 11, marginTop: 4 },
  mRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  mName: { fontSize: 15, fontWeight: '700' },
  mAmt: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  ok: { fontSize: 13, fontWeight: '700' },
  miniBtn: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 7, minWidth: 74, alignItems: 'center' },
  miniBtnT: { color: '#fff', fontSize: 13, fontWeight: '800' },
  dot: { width: 10, height: 10, borderRadius: 5 },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  headTitle: { fontSize: 17, fontWeight: '700' },
  headBtn: { fontSize: 16, minWidth: 40 },
  sheetCard: { borderRadius: 14, paddingHorizontal: 14 },
  inRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 },
  input: { width: 96, borderRadius: 10, borderWidth: 1, paddingHorizontal: 10, paddingVertical: 9, fontSize: 17, textAlign: 'right', fontVariant: ['tabular-nums'] },
  unit: { fontSize: 14 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', alignItems: 'center', padding: 24 },
  dayBox: { borderRadius: 16, padding: 18, width: '100%', maxWidth: 360 },
  dayGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  dayCell: { width: 40, height: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
});
