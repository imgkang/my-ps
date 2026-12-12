// 계획 › 인출계획 — 웹 「인출 계획」. 결과 요약·인출 구간·연금 수입·그래프·연도별 인출.
//   계좌별 시작 잔액·세금·생존 나이 같은 계산은 모두 서버(/api/mypm/withdrawal), 앱은 받아서 더하고 표시만 한다.
//   편집: 인출 구간, 수익률·물가·계산 종료 나이·연금수입 포함/가산, 공적연금·주택연금 월액 — 서버 /api/mypm/wdplan
//   시나리오: 저장·불러오기·이름·삭제·순서 /api/mypm/wdplan(op scen*), 비교 /api/mypm/wdcompare (WdCompare)
//   맨 위: 도움말(?)·인출설정·계좌 통합(가상) — WdTools. 계좌 통합 실제 실행·인출 준비는 아직 웹 화면(아래 버튼).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Dimensions, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, type ScrollViewInstance, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { WdCompare } from '@/components/WdCompare';
import { WdPeriodSheet, contribLabel, typeLabel } from '@/components/WdPeriodSheet';
import { WdTimeline } from '@/components/WdTimeline';
import { WdConsSheet, WdHelpSheet, WdSettingsSheet } from '@/components/WdTools';
import { WebPanel } from '@/components/WebPanel';
import { Card, Centered, Pv, SectionTitle } from '@/components/ui';
import { Alert } from '@/lib/alert';
import { api, AuthError, type WdEdit, type WdIncome, type WdPeriod, type WdScenario, type WdView, type WdYearFx, type WdYearRow } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useTheme, type Theme } from '@/lib/theme';
import { usePortfolio } from '@/lib/usePortfolio';

const tap = () => Haptics.selectionAsync().catch(() => {});
const MAN = 1e4;
const fmtMan = (won: number) => {
  const v = won / MAN;
  if (Math.abs(v) >= 10000) return `${(v / 10000).toFixed(Math.abs(v) >= 100000 ? 1 : 2).replace(/\.?0+$/, '')}억`;
  return `${Math.round(v).toLocaleString('ko-KR')}만`;
};
// 연도별 목록: 그해 명목 금액의 월액 (웹 연도 상세 '만원/월 · 명목')
const manM = (won: number) => { const x = won / 12 / MAN; return `${(Math.abs(x) >= 100 ? Math.round(x) : Math.round(x * 10) / 10).toLocaleString('ko-KR')}만`; };
const f1 = (v: number) => (v > 0 && v < 10 ? v.toFixed(1) : Math.round(v).toLocaleString('ko-KR'));
const taxOf = (r: WdYearRow) => r.retireTax + r.pensionTax + r.npTax + r.health;
const PUB_MY = '#10b981', PUB_WIFE = '#14b8a6', HOUSE = '#f97316', RTAX = '#ef4444', NPTAX = '#eab308', HI = '#0f766e';
const MODE_LABEL: Record<string, string> = { none: '정상', delay: '연기', early: '조기' };

type Series = { key: string; label: string; color: string; vals: number[] };

// 연도별 쌓은 막대 — 누르면 그 해 선택(값은 그래프 카드 안 정보 카드에 표시)
function StackYears({ years, series, selected, onSelect, t }: { years: number[]; series: Series[]; selected: number; onSelect: (i: number) => void; t: Theme }) {
  const tot = years.map((_, i) => series.reduce((a, x) => a + Math.max(0, x.vals[i]), 0));
  const max = Math.max(1, ...tot);
  const H = 150;
  const step = Math.ceil(years.length / 6);
  const gap = Math.max(1, Math.ceil(years.length / 9));   // 선택 연도 글자와 겹치는 가까운 눈금은 숨김
  return (
    <View>
      <View style={{ height: H, flexDirection: 'row', alignItems: 'flex-end', gap: years.length > 30 ? 1.5 : 3 }}>
        {years.map((y, i) => (
          <Pressable key={y} style={{ flex: 1, height: '100%', justifyContent: 'flex-end' }} onPress={() => { tap(); onSelect(i); }}>
            <View style={{ opacity: selected === i ? 1 : 0.5, borderTopLeftRadius: 3, borderTopRightRadius: 3, overflow: 'hidden' }}>
              {series.slice().reverse().map((x) => (x.vals[i] > 0 ? <View key={x.key} style={{ height: (x.vals[i] / max) * H, backgroundColor: x.color }} /> : null))}
              {tot[i] <= 0 ? <View style={{ height: 2, backgroundColor: t.line }} /> : null}
            </View>
          </Pressable>
        ))}
      </View>
      <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.line }} />
      <View style={{ height: 18, marginTop: 4 }}>
        {years.map((y, i) => (i === selected || (i % step === 0 && Math.abs(i - selected) >= gap) ? (
          <Text key={y} numberOfLines={1} style={[s.axis, { color: i === selected ? t.text : t.sub, left: `${((i + 0.5) / years.length) * 100}%`, fontWeight: i === selected ? '700' : '400' }]}>{`'${String(y).slice(2)}`}</Text>
        ) : null))}
      </View>
    </View>
  );
}

function Row({ k, v, color, t, bold, dot, pv }: { k: string; v: string; color?: string; t: Theme; bold?: boolean; dot?: string; pv?: boolean }) {
  return (
    <View style={s.kv}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
        {dot ? <View style={[s.dot, { backgroundColor: dot }]} /> : null}
        <Text style={[s.k, { color: t.sub }]} numberOfLines={1}>{k}</Text>
      </View>
      <Pv on={!!pv} style={[s.v, { color: color ?? t.text }, bold && { fontWeight: '800' }]}>{v}</Pv>
    </View>
  );
}

// 연도 표 — 왼쪽 항목 이름은 고정, 연도 칸은 가로로 넘김. 같은 화면의 모든 표가 함께 움직임(HSync).
//   열 머리(연도)를 누르면 그 해로 이동. 칸 높이를 고정해 이름 열과 줄이 맞음
type YtCell = { top?: string; topColor?: string; bot?: string; botColor?: string };
type YtLine = { label: string; cells: YtCell[]; bold?: boolean; strong?: boolean; fk?: string };
type HSync = {
  x: number; driver: string | null; refs: Map<string, ScrollViewInstance | null>; w: Map<string, number>;
  sel: number; fromScroll: boolean; lock: (on: boolean) => void; settle: (i: number) => void;
};
const COL_W = 70, HEAD_H = 28;
function YearTable({ id, sync, ys, selY, onPick, lines, t, labelW = 64, fxKey, onFx }: {
  id: string; sync: HSync; ys: number[]; selY: number; onPick: (y: number) => void; lines: YtLine[]; t: Theme;
  labelW?: number; fxKey?: string | null; onFx?: (k: string) => void;
}) {
  const hi = t.down + '1f';
  const lineH = (ln: YtLine) => (ln.cells.some((c) => c.bot) ? 40 : 30);
  const border = (ln: YtLine) => ({ borderTopColor: ln.strong ? t.sub : t.line, borderTopWidth: ln.strong ? 1 : StyleSheet.hairlineWidth });
  // 손으로 넘기는 표(driver)만 다른 표를 끌고 감. 따라 움직인 표의 scroll 이벤트가 늦게 와서
  //   서로 되끌어 당기며 떨리던 문제 → 휴대폰에서는 driver 가 아니면 무시 (웹은 휠 스크롤이라 위치 차이로 판단)
  const onScroll = (x: number) => {
    if (Platform.OS !== 'web' && sync.driver !== id) return;
    if (Math.abs(x - sync.x) < 1) return;
    sync.x = x;
    sync.refs.forEach((r, k) => { if (k !== id) r?.scrollTo({ x, animated: false }); });
    // 선택한 해 = 오른쪽 끝에서 두 번째로 '다 보이는' 열 (4칸이 보이면 세 번째 열)
    //   → 오른쪽으로 넘기다 선택 해 오른쪽 열이 가려지기 시작하면 한 칸 왼쪽, 반대로 오른쪽 두 번째 열이 다 보이면 한 칸 오른쪽
    const w = sync.w.get(id) ?? COL_W * 4;
    const i = Math.floor((x + w + 0.5) / COL_W) - 2;
    if (i !== sync.sel) { sync.sel = i; sync.settle(i); }
  };
  return (
    <View style={[s.tb, { backgroundColor: t.card, borderColor: t.line, flexDirection: 'row' }]}>
      <View style={{ width: labelW }}>
        <View style={[s.tcell0, { height: HEAD_H, backgroundColor: t.chip }]}><Text style={[s.th, { color: t.sub }]}>만원</Text></View>
        {lines.map((ln, i) => (
          <Pressable key={ln.label + i} disabled={!ln.fk || !onFx} onPress={() => ln.fk && onFx?.(ln.fk)} style={[s.tcell0, { height: lineH(ln) }, border(ln)]}>
            <Text style={[s.td, { color: ln.fk && fxKey === ln.fk ? t.down : ln.bold ? t.text : t.sub, fontWeight: ln.bold ? '800' : '400' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.7}>{ln.label}{ln.fk && onFx ? ' ⓘ' : ''}</Text>
          </Pressable>
        ))}
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} scrollEventThrottle={16}
        ref={(r) => { sync.refs.set(id, r); }}
        onLayout={(e) => { sync.w.set(id, e.nativeEvent.layout.width); sync.refs.get(id)?.scrollTo({ x: sync.x, animated: false }); }}
        onTouchStart={() => { sync.driver = id; }}
        onScrollBeginDrag={() => { sync.driver = id; sync.lock(true); }}
        onScrollEndDrag={() => sync.lock(false)}
        onScroll={(e) => onScroll(e.nativeEvent.contentOffset.x)}>
        <View>
          <View style={{ flexDirection: 'row', height: HEAD_H, backgroundColor: t.chip }}>
            {ys.map((y) => (
              <Pressable key={y} onPress={() => onPick(y)} style={[s.tcell, y === selY && { backgroundColor: hi }]}>
                <Text style={[s.th, { color: y === selY ? t.down : t.sub, fontWeight: y === selY ? '800' : '700' }]}>{y}</Text>
              </Pressable>
            ))}
          </View>
          {lines.map((ln, i) => (
            <View key={ln.label + i} style={[{ flexDirection: 'row', height: lineH(ln) }, border(ln)]}>
              {ln.cells.map((c, j) => (
                <View key={j} style={[s.tcell, ys[j] === selY && { backgroundColor: hi }]}>
                  <Text style={[s.td, { color: c.topColor ?? t.text, textAlign: 'right', fontWeight: ln.bold ? '800' : '500' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{c.top ?? ''}</Text>
                  {c.bot ? <Text style={[s.tdS, { color: c.botColor ?? '#7c3aed', textAlign: 'right' }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.75}>{c.bot}</Text> : null}
                </View>
              ))}
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}

// 항목 계산식 (서버가 만든 글자 줄)
function FxBox({ f, t, card }: { f: { title: string; lines: string[] }; t: Theme; card?: boolean }) {
  return (
    <View style={[s.fx, { backgroundColor: card ? t.card : t.chip, borderLeftColor: t.down }]}>
      <Text style={[s.fxT, { color: t.text, fontWeight: '700' }]}>계산식 · 그해 연간 금액</Text>
      {f.lines.map((l, i) => <Text key={i} style={[s.fxT, { color: t.sub }]}>{l}</Text>)}
    </View>
  );
}

// 숫자 하나 고치는 작은 창 (수익률·물가·종료 나이·연금 월액)
type NumEditCfg = { title: string; unit: string; value: string; help?: string; decimal?: boolean; pv?: boolean; extra?: 'income'; income?: WdIncome; onSave: (v: number, mode?: string, years?: number) => Promise<void> };
function NumEdit({ cfg, onClose, t }: { cfg: NumEditCfg | null; onClose: () => void; t: Theme }) {
  const [v, setV] = useState('');
  const [mode, setMode] = useState('none');
  const [yrs, setYrs] = useState('1');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!cfg) return;
    setV(cfg.value); setMode(cfg.income?.mode ?? 'none'); setYrs(String(cfg.income?.years || 1));
  }, [cfg]);
  if (!cfg) return null;
  const save = async () => {
    const n = Number(v);
    if (!isFinite(n) || v === '') { Alert.alert('숫자를 입력해 주세요'); return; }
    setBusy(true);
    try { await cfg.onSave(n, cfg.income ? mode : undefined, cfg.income && mode !== 'none' ? Number(yrs) || 1 : undefined); onClose(); }
    catch { /* 오류는 edit() 에서 이미 알림 */ }
    finally { setBusy(false); }
  };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.dim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[s.pop, { backgroundColor: t.card }]}>
          <Text style={[s.popTitle, { color: t.text }]}>{cfg.title}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 }}>
            <TextInput value={v} onChangeText={(x) => setV(x.replace(cfg.decimal ? /[^\d.]/g : /[^\d]/g, ''))} autoFocus selectTextOnFocus
              keyboardType={cfg.decimal ? 'decimal-pad' : 'number-pad'} style={[s.popInput, { color: t.text, borderColor: t.line, backgroundColor: t.bg }]} />
            {cfg.pv && cfg.unit.startsWith('만원') ? (   // 물가연동 금액(공적연금 등): 단위에 「오늘」
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', flexShrink: 0 }}>
                <Pv style={{ color: t.sub, fontSize: 15 }}>만원</Pv>
                <Text style={{ color: t.sub, fontSize: 15 }}>{cfg.unit.slice(2)}</Text>
              </View>
            ) : <Text style={{ color: t.sub, fontSize: 15 }}>{cfg.unit}</Text>}
          </View>
          {cfg.income ? (
            <View style={{ marginTop: 14, gap: 10 }}>
              <View style={[s.seg, { backgroundColor: t.line }]}>
                {cfg.income.modes.map((m) => (
                  <Pressable key={m} onPress={() => { tap(); setMode(m); }} style={[s.segBtn, mode === m && { backgroundColor: t.card }]}>
                    <Text style={[s.segText, { color: mode === m ? t.text : t.sub }]}>{MODE_LABEL[m]}</Text>
                  </Pressable>
                ))}
              </View>
              {mode !== 'none' ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                  <TextInput value={yrs} onChangeText={(x) => setYrs(x.replace(/[^\d]/g, '').slice(0, 1))} keyboardType="number-pad"
                    style={[s.popInput, { width: 70, color: t.text, borderColor: t.line, backgroundColor: t.bg }]} />
                  <Text style={{ color: t.sub, fontSize: 15 }}>년 {MODE_LABEL[mode]} (최대 5년)</Text>
                </View>
              ) : null}
            </View>
          ) : null}
          {cfg.help ? <Text style={[s.help, { color: t.sub }]}>{cfg.help}</Text> : null}
          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 22, marginTop: 18 }}>
            <Pressable onPress={onClose} hitSlop={8}><Text style={{ color: t.sub, fontSize: 16 }}>취소</Text></Pressable>
            <Pressable onPress={save} disabled={busy} hitSlop={8}>
              {busy ? <ActivityIndicator color={t.accent} /> : <Text style={{ color: t.accent, fontSize: 16, fontWeight: '700' }}>저장</Text>}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

// 이름 입력 창 (새 시나리오 저장·이름 바꾸기)
function NameEdit({ cfg, onClose, t }: { cfg: { title: string; value: string; over?: WdScenario[]; onSave: (name: string) => Promise<void>; onOver?: (x: WdScenario) => Promise<void> } | null; onClose: () => void; t: Theme }) {
  const [v, setV] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { if (cfg) setV(cfg.value); }, [cfg]);
  if (!cfg) return null;
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); onClose(); } catch { /* 알림은 edit() 에서 */ } finally { setBusy(false); } };
  const save = () => { const n = v.trim(); if (!n) { Alert.alert('이름을 입력하세요'); return; } run(() => cfg.onSave(n)); };
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.dim}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View style={[s.pop, { backgroundColor: t.card }]}>
          <Text style={[s.popTitle, { color: t.text }]}>{cfg.title}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginTop: 14 }}>
            <TextInput value={v} onChangeText={setV} autoFocus selectTextOnFocus maxLength={40} returnKeyType="done" onSubmitEditing={save}
              style={[s.popInput, { color: t.text, borderColor: t.line, fontSize: 17 }]} />
          </View>
          {cfg.over?.length ? (
            <>
              <Text style={[s.help, { color: t.sub }]}>또는 기존 시나리오에 덮어쓰기</Text>
              <ScrollView style={{ maxHeight: 220, marginTop: 6 }}>
                {cfg.over.map((x) => (
                  <Pressable key={x.idx} disabled={busy} onPress={() => Alert.alert(`'${x.name}'을(를) 현재 설정으로 덮어쓸까요?`, undefined, [
                    { text: '취소', style: 'cancel' }, { text: '덮어쓰기', onPress: () => run(() => cfg.onOver!(x)) }])}
                    style={[s.owRow, { borderColor: t.line }]}>
                    <View style={{ flex: 1 }}>
                      <Text style={[s.setK, { color: t.text, flex: 0 }]} numberOfLines={1}>{x.name}</Text>
                      <Text style={[s.small, { color: t.sub }]}>{x.savedAt} 저장{x.monthlyNet != null ? ` · 월 ${x.monthlyNet.toLocaleString('ko-KR')}만` : ''}</Text>
                    </View>
                    <Text style={{ color: '#b45309', fontSize: 13, fontWeight: '700' }}>덮어쓰기</Text>
                  </Pressable>
                ))}
              </ScrollView>
            </>
          ) : null}
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
            <Pressable onPress={onClose} style={[s.popBtn, { backgroundColor: t.chip }]}><Text style={{ color: t.text, fontSize: 16, fontWeight: '700' }}>취소</Text></Pressable>
            <Pressable onPress={save} disabled={busy} style={[s.popBtn, { backgroundColor: t.accent }]}>
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>저장</Text>}
            </Pressable>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export default function PlanWithdraw() {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const { data, reload } = usePortfolio();
  const [view, setView] = useState<WdView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pulling, setPulling] = useState(false);   // 당겨서 새로고침 중일 때만 위쪽 동그라미 표시
  const seq = useRef(0);
  const [sheet, setSheet] = useState<{ idx: number | null; insertAt: number } | null>(null);
  const [numEdit, setNumEdit] = useState<NumEditCfg | null>(null);
  const [chart, setChart] = useState<'wd' | 'bal' | 'tax'>('wd');
  const [per, setPer] = useState<'m' | 'y'>('m');   // 그래프·연도별 목록: 월간/연간 금액
  const [pv, setPv] = useState(false);   // 그래프: 기본 명목 금액 (오늘 돈 가치로 바꿔 볼 수 있음)
  const [sel, setSel] = useState<number | null>(null);
  const [fx, setFx] = useState<WdYearFx | null>(null);   // 선택한 해의 항목별 계산식
  const [fxOpen, setFxOpen] = useState<string | null>(null);
  const fxSeq = useRef(0);
  const fxYearRef = useRef<number | undefined>(undefined);
  // 자세히 표들의 가로 넘김 맞추기 — 손으로 넘기는 표(driver)를 다른 표가 따라감. 넘기는 동안 세로 스크롤은 멈춤
  const [lockY, setLockY] = useState(false);
  const hsync = useRef<HSync>({ x: 0, driver: null, refs: new Map(), w: new Map(), sel: -1, fromScroll: false, lock: () => {}, settle: () => {} }).current;
  hsync.lock = (on) => setLockY(on);
  hsync.settle = (i) => { const n = Math.max(0, Math.min(i, rows.length - 1)); if (n === rows.findIndex((x) => x.y === fxYearRef.current)) return; hsync.fromScroll = true; setSel(n); };
  const [web, setWeb] = useState(false);
  const [tool, setTool] = useState<'help' | 'set' | 'cons' | null>(null);   // 도움말·인출설정·계좌 통합 창
  const [scPick, setScPick] = useState(false);   // 시나리오 드롭다운 목록
  const [nameEdit, setNameEdit] = useState<Parameters<typeof NameEdit>[0]['cfg']>(null);
  const [cmp, setCmp] = useState<string[] | null>(null);
  const [pList, setPList] = useState(false);   // 인출 구간 목록(자세히) 펼침
  const dataVersion = data?.derived.dataVersion;

  // 화면을 열 때와 데이터 버전이 바뀔 때 두 번 불릴 수 있어, 마지막 요청 결과만 쓴다
  //   (불러오기를 RefreshControl 에 묶으면 iOS 에서 켜졌다 바로 꺼질 때 동그라미가 멈춘 채 남는 문제가 있어 분리)
  const load = useCallback(async () => {
    if (!token) return;
    const my = ++seq.current;
    setErr(null);
    try { const v = await api.withdrawal(token); if (my === seq.current) setView(v); }
    catch (e) {
      if (my !== seq.current) return;
      if (e instanceof AuthError) { await signOut(); return; }
      setErr(e instanceof Error ? e.message : '불러오기 실패');
    }
  }, [token, signOut]);
  const onPull = async () => {
    tap(); setPulling(true);
    try { await Promise.all([load(), reload()]); } finally { setPulling(false); }
  };
  useEffect(() => { load(); }, [load, dataVersion]);

  const edit = async (e: WdEdit) => {
    if (!token) return;
    try { await api.editWd(token, e); await load(); reload(); }
    catch (x) {
      if (x instanceof AuthError) { await signOut(); return; }
      Alert.alert('저장하지 못했어요', x instanceof Error ? x.message : '잠시 후 다시 시도해 주세요');
      throw x;
    }
  };

  const rows = useMemo(() => (view?.rows ?? []).filter((r) => r.on), [view]);
  const years = rows.map((r) => r.y);
  const adj = (r: WdYearRow, won: number) => (pv ? won / r.infl : won);

  const series: Series[] = useMemo(() => {
    if (!view) return [];
    const accs = view.accounts;
    const a = (r: WdYearRow, v: number) => (pv ? v / r.infl : v);
    const list: Series[] = [];
    if (chart === 'wd') {
      for (const x of accs) list.push({ key: x.id, label: x.name, color: x.color, vals: rows.map((r) => a(r, (r.w[x.id]?.[0] ?? 0) + (r.w[x.id]?.[1] ?? 0) + (r.w[x.id]?.[2] ?? 0))) });
      list.push({ key: 'pubMy', label: view.hasWife ? '공적연금(나)' : '공적연금', color: PUB_MY, vals: rows.map((r) => a(r, r.myPub)) });
      if (view.hasWife) list.push({ key: 'pubWife', label: `공적연금(${view.wifeTitle})`, color: PUB_WIFE, vals: rows.map((r) => a(r, r.wifePub)) });
      list.push({ key: 'house', label: '주택연금', color: HOUSE, vals: rows.map((r) => a(r, r.housing)) });
    } else if (chart === 'bal') {
      for (const x of accs) list.push({ key: x.id, label: x.name, color: x.color, vals: rows.map((r) => a(r, r.bal?.[x.id] ?? 0)) });
    } else {
      for (const x of accs) list.push({ key: x.id, label: `${x.name} 연금소득세`, color: x.color, vals: rows.map((r) => a(r, r.w[x.id]?.[3] ?? 0)) });
      list.push({ key: 'rtax', label: '퇴직소득세', color: RTAX, vals: rows.map((r) => a(r, r.retireTax)) });
      list.push({ key: 'nptax', label: '공적연금 세금', color: NPTAX, vals: rows.map((r) => a(r, r.npTax)) });
      list.push({ key: 'hi', label: '건강보험료', color: HI, vals: rows.map((r) => a(r, r.health)) });
    }
    return list.filter((x) => x.vals.some((v) => v > 0));
  }, [view, rows, chart, pv]);

  // 선택한 해가 바뀌면 그해 계산식을 받아 둔다 (마지막 요청 결과만 사용)
  const fxYear = rows.length ? rows[sel == null ? Math.max(0, years.indexOf(view?.currentYear ?? 0)) : Math.min(sel, rows.length - 1)]?.y : undefined;
  useEffect(() => {
    setFxOpen(null);
    if (!token || fxYear == null) return;
    const my = ++fxSeq.current;
    api.wdYear(token, fxYear).then((v) => { if (my === fxSeq.current) setFx(v); }).catch(() => { if (my === fxSeq.current) setFx(null); });
  }, [token, fxYear, view]);
  fxYearRef.current = fxYear;
  // 선택한 해가 (‹ ›·그래프·연도 머리로) 바뀌면 그 해가 오른쪽에서 두 번째 다 보이는 열(=4칸 중 세 번째)에 오게 넘김.
  //   표를 손으로 넘겨서 바뀐 경우는 그대로 둠(넘기는 중에 끌어당기지 않음)
  useEffect(() => {
    const i = rows.findIndex((x) => x.y === fxYear);
    if (i < 0) return;
    if (hsync.fromScroll) { hsync.fromScroll = false; return; }
    hsync.sel = i;
    const vw = hsync.w.get('sum') ?? Math.min(Dimensions.get('window').width, 640) - 32 - 32 - 64;   // 표에서 연도 칸이 보이는 폭
    const x = Math.max(0, Math.min((i + 2) * COL_W - vw, rows.length * COL_W - vw));
    hsync.x = x;
    hsync.refs.forEach((r) => r?.scrollTo({ x, animated: false }));
  }, [fxYear, rows, hsync]);
  if (!view) return <Centered loading={!err} message={err ?? ''} action={err ? '다시 시도' : undefined} onAction={load} />;

  const m = view.metrics;
  const wt = view.wifeTitle || '아내';
  const ages = (y: number, myAge: number | null, wifeAge: number | null) =>
    [myAge != null ? `${view.hasWife ? '나 ' : ''}${myAge}세` : '', view.hasWife && wifeAge != null ? `${wt} ${wifeAge}세` : ''].filter(Boolean).join(' · ');
  const ySel = sel == null ? Math.max(0, years.indexOf(view.currentYear) >= 0 ? years.indexOf(view.currentYear) : 0) : Math.min(sel, years.length - 1);
  const rSel = rows[ySel];
  const selTotal = rSel ? series.reduce((a, x) => a + x.vals[ySel], 0) : 0;
  const perW = per === 'm' ? '월' : '연';
  const mm = (won: number) => (per === 'm' ? manM(won) : fmtMan(won));            // 연간 명목 금액(원) → 월액/연액 표시
  const amt = (won: number) => (chart === 'bal' ? fmtMan(won) : mm(won));          // 그래프 정보 카드 (잔액은 그대로)
  const win = rows;   // 자세히 표: 모든 해 (가로로 넘김, 선택한 해를 가운데로)
  const sm = (x: string) => x.replace(/만$/, '');   // 표 칸: 만원 단위는 '만' 생략
  const pickY = (y: number) => { const i = years.indexOf(y); if (i >= 0 && i !== ySel) { tap(); setSel(i); } };
  const goYear = (d: number) => { const n = ySel + d; if (n < 0 || n >= years.length) return; tap(); setSel(n); };
  const surv = (() => {
    const age = m?.survivalAge, ea = m?.endAge ?? view.settings.endAge;
    if (age == null) return { c: t.sub, t: '' };
    if (age >= 100) return { c: '#16a34a', t: '100세까지 충분' };
    if (age > ea) return { c: '#16a34a', t: `${ea}세 이후 ${age - ea}년 더` };
    if (age >= ea) return { c: '#65a30d', t: `${ea}세까지 딱 맞게` };
    return { c: age >= ea - 5 ? '#d97706' : t.up, t: `${ea}세보다 ${ea - age}년 일찍` };
  })();
  const by = view.myBirthYear, wby = view.wifeBirthYear;
  const atAge = (y: number) => (by ? `(${y - by}세)` : '');

  // 경고 문구 (웹 _wdDryWarnHtml / _wdUpdateShortfall)
  const warns: string[] = [];
  if (m?.gapFrom) {
    const span = m.gapTo && m.gapTo !== m.gapFrom ? `${m.gapFrom}년${atAge(m.gapFrom)}~${m.gapTo}년${atAge(m.gapTo)}` : `${m.gapFrom}년${atAge(m.gapFrom)}`;
    warns.push(`${span}에는 꺼낼 수 있는 계좌 잔액이 모자라 계획한 금액을 다 받지 못해요. 이후 계좌에 돈이 들어와 회복되므로 생존 나이에는 넣지 않았어요.`);
  }
  if (m) {
    const items = [
      m.myDryYear ? { y: m.myDryYear, who: '본인', other: wt, age: by ? m.myDryYear - by : null } : null,
      view.hasWife && m.wifeDryYear ? { y: m.wifeDryYear, who: wt, other: '본인', age: wby ? m.wifeDryYear - wby : null } : null,
    ].filter((x): x is { y: number; who: string; other: string; age: number | null } => !!x)
      .filter((x) => !(m.depletedEarly && m.depletedYear && x.y >= m.depletedYear)).sort((a, b) => a.y - b.y);
    const it = items[0];
    if (it) warns.push(`${it.who} 계좌가 ${it.y}년${it.age != null ? `(${it.age}세)` : ''}에 먼저 바닥나요. 그 뒤엔 ${it.other} 계좌에서 더 꺼내야 해서 생존 나이는 두 사람 계좌를 합쳐 계산했어요.${m.depletedEarly ? '' : ' 인출 배분(비율·부족분 충당)을 조정해 보세요.'}`);
    if (m.depletedEarly && m.depletedYear) {
      const dep = `${m.depletedYear}년${atAge(m.depletedYear)}부터 ${view.hasWife ? '두 사람 계좌를 합쳐도' : '계좌 잔액이'} 모자라 계획한 금액을 다 꺼내지 못해요.`;
      const sf = view.shortfall;
      if (sf && sf.maxMonthly != null) {
        const v = sf.maxMonthly, tg = sf.target;
        if (tg > 0 && v >= tg) warns.push(`지금 배분대로면 ${m.depletedYear}년${atAge(m.depletedYear)}부터 다 꺼내지 못하지만 돈이 모자란 건 아니에요. ${view.hasWife ? '두 사람 계좌에서 나눠 꺼내도록' : '해마다 고르게'} 바꾸면 ${view.settings.endAge}세까지 최대 월 ${v.toLocaleString('ko-KR')}만원(세후·현재가치, 공적연금 포함)까지 쓸 수 있어 목표 월 ${tg.toLocaleString('ko-KR')}만원을 채울 수 있어요.`);
        else warns.push(`지금 계획대로면 ${dep} 지금 수준으로 ${view.settings.endAge}세까지 쓰려면 최대 월 ${v.toLocaleString('ko-KR')}만원(세후·현재가치, 공적연금 포함)까지 꺼낼 수 있어요.${tg > 0 ? ` 목표 월 ${tg.toLocaleString('ko-KR')}만원보다 월 ${(tg - v).toLocaleString('ko-KR')}만원 부족해요.` : ''}`);
      } else warns.push(`지금 계획대로면 ${dep}`);
    }
  }

  const periodAmt = (p: WdPeriod) => (p.type === 'pct' ? `${p.pct}%` : p.type === 'drain' ? (p.drain?.infeasible ? '계산 불가' : `${p.totalAmount.toLocaleString('ko-KR')}만`) : `${p.totalAmount.toLocaleString('ko-KR')}만`);
  const periodSplit = (p: WdPeriod) => {
    if (!view.hasWife) return '';
    if (p.type === 'pct') return '';
    if (p.type === 'drain') return `나 ${p.myAmount.toLocaleString('ko-KR')}만 + ${wt} ${p.wifeAmount.toLocaleString('ko-KR')}만`;
    if (p.wifeContrib === 'ratio') return `${wt} ${p.wifeRatio}% · 나머지 본인`;
    if (p.wifeContrib === 'topup') return `본인 ${p.myAmount.toLocaleString('ko-KR')}만${p.splitValType === 'nominal' ? '(명목)' : ''} · 나머지 ${wt}`;
    if (p.wifeContrib === 'drain') return `${wt}: ${p.wifeDrainYear ?? ''}년까지 소진 최대 ${p.wifeAmount.toLocaleString('ko-KR')}만 · 나머지 본인`;
    return `${wt} ${p.wifeAmount.toLocaleString('ko-KR')}만${p.splitValType === 'nominal' ? '(명목)' : ''} · 나머지 본인`;
  };
  const st = view.settings;
  const scens = view.scenarios ?? [];
  const base = view.scenBase;   // 마지막으로 불러온/저장한 시나리오 (서버 기억)
  const baseSc = base ? scens.find((x) => x.idx === base.idx) : undefined;
  const openSave = () => setNameEdit({
    title: '💾 현재 설정을 시나리오로 저장', value: baseSc ? baseSc.name : `시나리오 ${scens.length + 1}`, over: scens,
    onSave: async (name) => {
      const dup = scens.find((x) => x.name === name);
      if (dup && !(await new Promise<boolean>((ok) => Alert.alert(`'${name}'이(가) 이미 있어요. 덮어쓸까요?`, undefined, [{ text: '취소', style: 'cancel', onPress: () => ok(false) }, { text: '덮어쓰기', onPress: () => ok(true) }])))) throw new Error('cancel');
      await edit({ op: 'scenSave', name });
    },
    onOver: async (x) => { await edit({ op: 'scenSave', overIdx: x.idx, overName: x.name }); },
  });
  // 고르면 바로 불러온다 (웹 드롭다운과 같음). 저장 안 한 수정이 있으면 한 번 묻는다
  const loadScen = (x: WdScenario) => {
    setScPick(false);
    if (base && base.idx === x.idx && !base.modified) return;
    const go = () => { edit({ op: 'scenLoad', idx: x.idx, name: x.name }).catch(() => {}); };
    if (!base || base.modified) Alert.alert(`'${x.name}' 불러오기`, '지금 설정이 시나리오로 저장돼 있지 않아요. 불러오면 지금 인출 설정·연금 가정·적립계획이 바뀌어요.', [
      { text: '취소', style: 'cancel' }, { text: '불러오기', onPress: go }]);
    else go();
  };
  const delScen = (x: WdScenario) => Alert.alert(`'${x.name}'을(를) 삭제할까요?`, undefined, [
    { text: '취소', style: 'cancel' },
    { text: '삭제', style: 'destructive', onPress: () => { edit({ op: 'scenDelete', idx: x.idx, name: x.name }).catch(() => {}); } },
  ]);
  const scMeta = (x: WdScenario) => [x.savedAt ? `${x.savedAt} 저장` : '', x.startYear ? `${x.startYear}년 시작` : '', x.returnRate != null ? `수익률 ${x.returnRate}%` : '', x.monthlyNet != null ? `월 ${x.monthlyNet.toLocaleString('ko-KR')}만` : ''].filter(Boolean).join(' · ');
  const openCompare = () => {
    const b0 = baseSc ?? scens[0];
    setCmp(['cur', String(b0.idx)]);
  };

  return (
    <ScrollView style={{ backgroundColor: t.bg }} contentContainerStyle={{ paddingTop: 4, paddingBottom: 120 }}
      directionalLockEnabled scrollEnabled={!lockY}
      refreshControl={<RefreshControl refreshing={pulling} onRefresh={onPull} tintColor={t.accent} />}>

      {/* 제목 줄: 도움말 · 인출설정 · 계좌 통합 (웹 인출계획 제목 옆 버튼) */}
      <View style={s.toolRow}>
        <Text style={[s.toolTitle, { color: t.text }]}>인출계획</Text>
        <Pressable onPress={() => { tap(); setTool('help'); }} hitSlop={8} style={[s.helpDot, { borderColor: t.sub }]}>
          <Text style={[s.helpQ, { color: t.sub }]}>?</Text>
        </Pressable>
        <View style={{ flex: 1 }} />
        <Pressable onPress={() => { tap(); setTool('set'); }} style={[s.toolBtn, { borderColor: t.line, backgroundColor: t.card }]}>
          <Text style={[s.toolBtnT, { color: t.text }]}>인출설정</Text>
        </Pressable>
        <Pressable onPress={() => { tap(); setTool('cons'); }} style={[s.toolBtn, { borderColor: view.cons.virtual ? t.accent : t.line, backgroundColor: view.cons.virtual ? t.accentSoft : t.card }]}>
          <Text style={[s.toolBtnT, { color: view.cons.virtual ? t.accent : t.text }]}>계좌 통합{view.cons.virtual ? ' ✓' : ''}</Text>
        </Pressable>
      </View>

      {/* 현재가치 표시 안내 — 화면 맨 위 한 번만 */}
      <View style={s.legend}>
        <Pv style={[s.legendT, { color: t.sub, fontWeight: '700' }]}>123</Pv>
        <Text style={[s.legendT, { color: t.sub }]}> 오늘 돈 가치(현재가치) · 표시 없으면 그해 실제 금액(명목)</Text>
      </View>

      {/* 시나리오 */}
      <SectionTitle right={
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <Pressable onPress={() => { tap(); openSave(); }} style={[s.pvBtn, { backgroundColor: t.chip }]}><Text style={[s.pvText, { color: t.text }]}>💾 저장</Text></Pressable>
          {scens.length ? <Pressable onPress={() => { tap(); openCompare(); }} style={[s.pvBtn, { backgroundColor: t.accentSoft }]}><Text style={[s.pvText, { color: t.accent }]}>⚖️ 비교</Text></Pressable> : null}
        </View>
      }>시나리오</SectionTitle>
      <Card style={{ paddingVertical: 10 }}>
        {scens.length ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Pressable onPress={() => { tap(); setScPick(true); }} style={[s.dd, { borderColor: t.line, backgroundColor: t.bg }]}>
              <View style={{ flex: 1 }}>
                <Text style={[s.ddT, { color: baseSc && !base?.modified ? t.text : t.sub }]} numberOfLines={1}>
                  {baseSc ? (base?.modified ? `'${baseSc.name}' 수정됨` : baseSc.name) : '현재 설정'}
                </Text>
                <Text style={[s.small, { color: base?.modified || !baseSc ? '#b45309' : t.sub, marginTop: 2 }]} numberOfLines={1}>
                  {baseSc && !base?.modified ? [baseSc.startYear ? `${baseSc.startYear}년` : '', baseSc.returnRate != null ? `${baseSc.returnRate}%` : '', baseSc.monthlyNet != null ? `월 ${baseSc.monthlyNet.toLocaleString('ko-KR')}만` : ''].filter(Boolean).join(' · ') : '저장 안 됨 · 💾 저장으로 남길 수 있어요'}
                </Text>
              </View>
              <Text style={[s.ddArrow, { color: t.sub }]}>▾</Text>
            </Pressable>
            {baseSc ? (
              <>
                <Pressable hitSlop={6} onPress={() => { tap(); setNameEdit({ title: '이름 바꾸기', value: baseSc.name, onSave: async (n) => { await edit({ op: 'scenRename', idx: baseSc.idx, name: baseSc.name, newName: n }); } }); }}
                  style={[s.icBtn, { backgroundColor: t.chip }]}><Text style={s.icT}>✏️</Text></Pressable>
                <Pressable hitSlop={6} onPress={() => { tap(); delScen(baseSc); }} style={[s.icBtn, { backgroundColor: t.chip }]}><Text style={s.icT}>🗑️</Text></Pressable>
              </>
            ) : null}
          </View>
        ) : <Text style={[s.foot2, { color: t.sub, paddingBottom: 0 }]}>저장된 시나리오가 없어요. 설정을 바꾼 뒤 「💾 저장」으로 시나리오를 만들면 나란히 비교할 수 있어요.</Text>}
      </Card>
      <Modal visible={scPick} transparent animationType="fade" onRequestClose={() => setScPick(false)}>
        <View style={s.dim}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => setScPick(false)} />
          <View style={[s.pick, { backgroundColor: t.card }]}>
            <Text style={[s.popTitle, { color: t.text, marginBottom: 6 }]}>시나리오 선택</Text>
            <ScrollView style={{ flexGrow: 0 }}>
              {scens.map((x, i) => {
                const on = base?.idx === x.idx;
                return (
                  <View key={x.idx} style={[s.pickRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                    <Pressable onPress={() => { tap(); loadScen(x); }} style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <Text style={[s.check, { color: t.accent }]}>{on ? '✓' : ''}</Text>
                      <View style={{ flex: 1 }}>
                        <Text style={[s.setK, { color: on ? t.accent : t.text, flex: 0 }]} numberOfLines={1}>{x.name}</Text>
                        <Text style={[s.small, { color: t.sub, marginTop: 2 }]} numberOfLines={1}>{[x.savedAt, x.startYear ? `${x.startYear}년` : '', x.returnRate != null ? `${x.returnRate}%` : ''].filter(Boolean).join(' · ')}</Text>
                      </View>
                      {x.monthlyNet != null ? <Text style={[s.setV, { color: t.text, fontSize: 14 }]}>월 {x.monthlyNet.toLocaleString('ko-KR')}만</Text> : null}
                    </Pressable>
                    <Pressable disabled={i === 0} hitSlop={4} onPress={() => { tap(); edit({ op: 'scenMove', idx: x.idx, name: x.name, dir: -1 }).catch(() => {}); }}
                      style={[s.mv, { opacity: i === 0 ? 0.25 : 1 }]}><Text style={{ color: t.sub, fontSize: 13 }}>▲</Text></Pressable>
                    <Pressable disabled={i === scens.length - 1} hitSlop={4} onPress={() => { tap(); edit({ op: 'scenMove', idx: x.idx, name: x.name, dir: 1 }).catch(() => {}); }}
                      style={[s.mv, { opacity: i === scens.length - 1 ? 0.25 : 1 }]}><Text style={{ color: t.sub, fontSize: 13 }}>▼</Text></Pressable>
                  </View>
                );
              })}
            </ScrollView>
            <Pressable onPress={() => setScPick(false)} style={[s.closeBtn, { backgroundColor: t.chip }]}><Text style={{ color: t.text, fontSize: 16, fontWeight: '700' }}>닫기</Text></Pressable>
          </View>
        </View>
      </Modal>

      {/* 결과 요약 */}
      <Card>
        {m ? (
          <>
            <Text style={[s.label, { color: t.sub }]}>세후 월 수령액</Text>
            <Pv style={[s.big, { color: t.text }]} numberOfLines={1} adjustsFontSizeToFit>{m.monthlyNetManwon.toLocaleString('ko-KR')}<Text style={[s.unit, { color: t.sub }]}> 만원</Text></Pv>
            <Text style={[s.small, { color: t.sub, marginTop: 2 }]}>인출 기간 평균 · 가장 적은 해 {m.minMonthlyNetManwon.toLocaleString('ko-KR')}만원</Text>
            <View style={[s.grid, { borderTopColor: t.line }]}>
              <View style={s.tile}>
                <Text style={[s.small, { color: t.sub }]}>⭐ 생존 나이</Text>
                <Text style={[s.tileV, { color: surv.c }]}>{m.survivalAge != null ? `${m.survivalAge}세` : '–'}</Text>
                <Text style={[s.tileSub, { color: t.sub }]}>{surv.t}</Text>
              </View>
              <View style={s.tile}>
                <Text style={[s.small, { color: t.sub }]}>{m.endAge}세 잔액</Text>
                <Pv style={[s.tileV, { color: t.text }]}>{(m.pvBalance / 100).toFixed(1)}억</Pv>
                <Text style={[s.tileSub, { color: t.sub }]}>계산 종료 시점</Text>
              </View>
              <View style={s.tile}>
                <Text style={[s.small, { color: t.sub }]}>실효세율</Text>
                <Text style={[s.tileV, { color: t.up }]}>{m.effectiveTaxRate}%</Text>
                <Text style={[s.tileSub, { color: t.sub }]}>인출액 대비 세금</Text>
              </View>
              <View style={s.tile}>
                <Text style={[s.small, { color: t.sub }]}>💸 예상 세금</Text>
                <Pv on={!!m.tax} style={[s.tileV, { color: t.up }]}>{m.tax ? `월 ${f1(m.tax.avg)}만` : '–'}</Pv>
                <Text style={[s.tileSub, { color: t.sub }]}>{m.tax ? `최대 ${f1(m.tax.max)}만 (${m.tax.maxYear}년)` : '해당 없음'}</Text>
              </View>
              <View style={s.tile}>
                <Text style={[s.small, { color: t.sub }]}>🏥 건강보험료</Text>
                <Pv on={!!m.health} style={[s.tileV, { color: HI }]}>{m.health ? `월 ${f1(m.health.avg)}만` : '–'}</Pv>
                <Text style={[s.tileSub, { color: t.sub }]}>{m.health ? `최대 ${f1(m.health.max)}만${m.health.depN ? ` · 피부양 ${m.health.depN}년` : ''}` : '해당 없음'}</Text>
              </View>
              <View style={s.tile}>
                <Text style={[s.small, { color: t.sub }]}>📅 인출 기간</Text>
                <Text style={[s.tileV, { color: t.text }]}>{view.startYear}~</Text>
                <Text style={[s.tileSub, { color: t.sub }]}>{st.endAge}세({st.maxYear}년)까지 계산</Text>
              </View>
            </View>
            {warns.map((w, i) => (
              <View key={i} style={[s.warn, { backgroundColor: t.chip }]}><Text style={[s.warnText, { color: t.text }]}>{i === warns.length - 1 && m.depletedEarly ? '💡 ' : '⚠️ '}{w}</Text></View>
            ))}
          </>
        ) : <Text style={[s.empty, { color: t.sub }]}>{view.message || '인출 구간을 정하면 결과를 계산해 드려요.'}</Text>}
      </Card>

      {/* 인출 구간 */}
      <SectionTitle>인출 구간</SectionTitle>
      <Card>
        <WdTimeline view={view} onSave={(periods) => edit({ op: 'periods', periods })} onOpen={(i) => { tap(); setSheet({ idx: i, insertAt: i }); }}
          onAdd={(at) => setSheet({ idx: null, insertAt: at })} />
      </Card>
      <Pressable onPress={() => { tap(); setPList((x) => !x); }} style={s.pToggle}>
        <Text style={[s.pToggleT, { color: t.sub }]}>구간 목록 자세히 {pList ? '▴' : '▾'}</Text>
      </Pressable>
      {pList ? <Card style={{ paddingVertical: 4 }}>
        {view.periods.map((p, i) => (
          <Pressable key={i} onPress={() => { tap(); setSheet({ idx: i, insertAt: i }); }}
            style={[s.pRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
            <View style={{ flex: 1 }}>
              <View style={s.pTop}>
                <Text style={[s.pTitle, { color: t.text }]}>구간 {i + 1} · {p.startYear}~{p.endYear}년</Text>
                <Text style={[s.badge, { color: t.accent, backgroundColor: t.accentSoft }]}>{typeLabel(p.type)}</Text>
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'flex-end', marginTop: 6 }}>
                <Pv on={(p.type === 'fixed' || p.type === 'drain') && !p.drain?.infeasible} style={[s.pAmt, { color: t.text, marginTop: 0 }]}>{p.type === 'drain' ? '최대 ' : ''}{periodAmt(p)}</Pv>
                <Text style={[s.pUnit, { color: t.sub, marginBottom: 3 }]}>{p.type === 'pct' ? ' / 년' : ' / 월'}{p.type === 'pct' ? '' : p.type === 'nominal' ? '  명목·세전' : '  세후'}</Text>
              </View>
              {p.type === 'drain' ? <Text style={[s.pSub, { color: t.sub }]}>{p.drainYear}년 말까지 계좌 소진{p.drain?.capped ? ' (상한)' : ''}</Text> : null}
              {periodSplit(p) ? <Text style={[s.pSub, { color: t.sub }]}>{view.hasWife && p.type !== 'drain' ? `${contribLabel(p.wifeContrib, wt)} — ` : ''}{periodSplit(p)}</Text> : null}
            </View>
            <Text style={[s.chev, { color: t.sub }]}>›</Text>
          </Pressable>
        ))}
        {view.settings.minStartYear ? <Text style={[s.foot2, { color: t.sub }]}>{view.settings.minStartYear}년부터 인출할 수 있어요 (55세)</Text> : null}
      </Card> : null}

      {/* 인출 설정 */}
      <SectionTitle>인출 설정</SectionTitle>
      <Card style={{ paddingVertical: 4 }}>
        {([
          ['인출하는 동안 수익률', `${st.returnRate}%`, () => setNumEdit({ title: '인출하는 동안 수익률', unit: '% / 년', value: String(st.returnRate), decimal: true,
            help: '은퇴 후 인출하는 동안의 예상 연 수익률', onSave: (v) => edit({ op: 'settings', returnRate: v }) })],
          ['물가상승률', `${st.inflation}%`, () => setNumEdit({ title: '물가상승률', unit: '% / 년', value: String(st.inflation), decimal: true,
            help: '현재가치(오늘 돈 가치) 금액은 매년 이만큼 올려서 꺼내요', onSave: (v) => edit({ op: 'settings', inflation: v }) })],
          ['계산 종료 나이', `${st.endAge}세`, () => setNumEdit({ title: '계산 종료 나이', unit: '세', value: String(st.endAge),
            help: '본인 기준 이 나이까지 계산해요 (70~120세)', onSave: (v) => edit({ op: 'settings', endAge: v }) })],
        ] as [string, string, () => void][]).map(([k, v, on], i) => (
          <Pressable key={k} onPress={() => { tap(); on(); }} style={[s.setRow, i > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
            <Text style={[s.setK, { color: t.text }]}>{k}</Text>
            <Text style={[s.setV, { color: t.text }]}>{v}</Text>
            <Text style={[s.chev, { color: t.sub }]}>›</Text>
          </Pressable>
        ))}
        <View style={[s.setRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line, flexWrap: 'wrap' }]}>
          <Text style={[s.setK, { color: t.text }]}>연금 수입</Text>
          <View style={[s.seg, { backgroundColor: t.chip }]}>
            {(['include', 'add'] as const).map((k) => (
              <Pressable key={k} onPress={() => { tap(); if (st.pensionMode !== k) edit({ op: 'settings', pensionMode: k }).catch(() => {}); }}
                style={[s.segBtnSm, st.pensionMode === k && { backgroundColor: t.card }]}>
                <Text style={[s.segText, { color: st.pensionMode === k ? t.text : t.sub }]}>{k === 'include' ? '포함' : '가산'}</Text>
              </Pressable>
            ))}
          </View>
        </View>
        <Text style={[s.foot2, { color: t.sub, marginTop: 0 }]}>
          {st.pensionMode === 'include' ? '포함: 공적연금·주택연금을 월 인출액 안에 넣어요 (연금이 나오면 계좌에서 그만큼 덜 꺼냄)' : '가산: 공적연금·주택연금은 월 인출액에 더해서 받아요'}
        </Text>
        {view.incomes.map((x) => (
          <Pressable key={x.who + x.k} onPress={() => { tap(); setNumEdit({ title: `${view.hasWife ? (x.who === 'wife' ? `${wt} · ` : '나 · ') : ''}${x.label}`, unit: '만원 / 월', pv: true, value: String(x.monthlyManwon), income: x,
            help: '수령 시작 연도 등은 설정 화면에서 바꿀 수 있어요', onSave: (v, mode, years) => edit({ op: 'income', who: x.who, k: x.k, monthlyManwon: v, mode, years }) }); }}
            style={[s.setRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={[s.setK, { color: t.text }]}>{view.hasWife ? (x.who === 'wife' ? `${wt} · ` : '나 · ') : ''}{x.label}</Text>
              <Text style={[s.small, { color: t.sub }]}>{x.startYear ? `${x.startYear}년부터 · ` : ''}{MODE_LABEL[x.mode]}{x.mode !== 'none' ? ` ${x.years}년` : ''}</Text>
            </View>
            <Pv style={[s.setV, { color: t.text }]}>월 {x.monthlyManwon.toLocaleString('ko-KR')}만</Pv>
            <Text style={[s.chev, { color: t.sub }]}>›</Text>
          </Pressable>
        ))}
        {view.housing ? (
          <Pressable onPress={() => { tap(); setNumEdit({ title: '주택연금', unit: '만원 / 월', value: String(view.housing!.monthlyManwon), help: '명목 고정 월액 · 비과세',
            onSave: (v) => edit({ op: 'housing', monthlyManwon: v }) }); }}
            style={[s.setRow, { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
            <View style={{ flex: 1 }}>
              <Text style={[s.setK, { color: t.text }]}>🏠 주택연금</Text>
              <Text style={[s.small, { color: t.sub }]}>{view.housing.startYear || '?'}년 {view.housing.startMonth}월부터 · 정액</Text>
            </View>
            <Text style={[s.setV, { color: t.text }]}>월 {view.housing.monthlyManwon.toLocaleString('ko-KR')}만</Text>
            <Text style={[s.chev, { color: t.sub }]}>›</Text>
          </Pressable>
        ) : null}
        {!view.incomes.length && !view.housing ? <Text style={[s.foot2, { color: t.sub }]}>공적연금·주택연금은 설정에서 사용으로 켜면 여기에 나와요.</Text> : null}
      </Card>

      {view.ready && rows.length ? (
        <>
          {/* 그래프 */}
          <SectionTitle right={
            <View style={{ flexDirection: 'row', gap: 6 }}>
              <Pressable onPress={() => { tap(); setPer(per === 'm' ? 'y' : 'm'); }} style={[s.pvBtn, { backgroundColor: t.chip }]}>
                <Text style={[s.pvText, { color: t.text }]}>{per === 'm' ? '월간' : '연간'} ⇄</Text>
              </Pressable>
              <Pressable onPress={() => { tap(); setPv(!pv); }} style={[s.pvBtn, { backgroundColor: t.chip }]}>
                <Text style={[s.pvText, { color: t.text }]}>{pv ? '오늘 돈 가치' : '명목 금액'} ⇄</Text>
              </Pressable>
            </View>
          }>연도별 그래프</SectionTitle>
          <Card>
            <View style={[s.seg, { backgroundColor: t.chip, marginBottom: 14 }]}>
              {([['wd', '인출액'], ['bal', '잔액'], ['tax', '세금']] as const).map(([k, l]) => (
                <Pressable key={k} onPress={() => { tap(); setChart(k); }} style={[s.segBtn, chart === k && { backgroundColor: t.card }]}>
                  <Text style={[s.segText, { color: chart === k ? t.text : t.sub }]}>{l}</Text>
                </Pressable>
              ))}
            </View>
            {series.length ? <StackYears years={years} series={series} selected={ySel} onSelect={setSel} t={t} />
              : <Text style={[s.empty, { color: t.sub }]}>표시할 금액이 없어요.</Text>}
            {rSel ? (
              <View style={[s.info, { backgroundColor: t.chip }]}>
                <View style={[s.infoHead, { alignItems: 'center' }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Pressable onPress={() => goYear(-1)} disabled={ySel <= 0} hitSlop={8} style={[s.arrow, { backgroundColor: t.card, opacity: ySel <= 0 ? 0.35 : 1 }]}>
                      <Text style={[s.arrowT, { color: t.text }]}>‹</Text>
                    </Pressable>
                    <Text style={[s.infoTitle, { color: t.text, minWidth: 62, textAlign: 'center' }]}>{rSel.y}년</Text>
                    <Pressable onPress={() => goYear(1)} disabled={ySel >= years.length - 1} hitSlop={8} style={[s.arrow, { backgroundColor: t.card, opacity: ySel >= years.length - 1 ? 0.35 : 1 }]}>
                      <Text style={[s.arrowT, { color: t.text }]}>›</Text>
                    </Pressable>
                  </View>
                  <Pv on={pv} style={[s.infoTitle, { color: t.text }]}>{chart === 'bal' ? '' : `${perW} `}{amt(selTotal)}</Pv>
                </View>
                <Text style={{ fontSize: 13, color: t.sub, marginBottom: 4 }}>{ages(rSel.y, rSel.myAge, rSel.wifeAge)}</Text>
                {series.map((x) => (x.vals[ySel] > 0 ? <Row key={x.key} k={x.label} v={amt(x.vals[ySel])} t={t} dot={x.color} pv={pv} /> : null))}
                {chart === 'wd' ? (
                  <>
                    <View style={[s.sep, { backgroundColor: t.line }]} />
                    <Row k="세금·건강보험료" v={`−${mm(adj(rSel, taxOf(rSel)))}`} color={t.up} t={t} pv={pv} />
                    <Row k={`세후 ${perW} 수령`} v={mm(adj(rSel, rSel.inc - taxOf(rSel)))} t={t} bold pv={pv} />
                  </>
                ) : null}
                {rSel.myUnmet + rSel.wifeUnmet > 100000 ? <Text style={[s.small, { color: t.up }]}>⚠️ 잔액이 모자라 {perW} {mm(adj(rSel, rSel.myUnmet + rSel.wifeUnmet))}을 못 꺼냈어요</Text> : null}
                <Text style={[s.small, { color: t.sub }]}>{chart === 'bal' ? '연말 잔액' : per === 'm' ? '월 금액(그해 연간 ÷ 12)' : '그해 연간 금액'} · {pv ? `${view.currentYear}년 돈 가치로 환산` : '그해 명목 금액'}</Text>
              </View>
            ) : null}
          </Card>

          {/* 선택한 해 자세히 — 위 그래프에서 고른 해(‹ › 로 이동)만. 항목을 누르면 계산식 (서버 /api/mypm/wdyear) */}
          {rSel ? (() => {
            const r = rSel;
            const tax = taxOf(r);
            const dcSum = view.accounts.reduce((a, x) => a + (r.w[x.id]?.[1] ?? 0), 0);
            const net = r.inc - tax;
            const fxOf = (k: string) => (fx && fx.y === r.y ? fx.items[k] : undefined);
            const F = ({ k, fk, ...p }: Parameters<typeof Row>[0] & { fk: string }) => {
              const f = fxOf(fk);
              const on = !!f && fxOpen === fk;
              return (
                <>
                  <Pressable disabled={!f} onPress={() => { tap(); setFxOpen(on ? null : fk); }}>
                    <Row k={f ? `${k} ⓘ` : k} {...p} />
                  </Pressable>
                  {on ? <FxBox f={f!} t={t} /> : null}
                </>
              );
            };
            const pubs: [string, number, string, string][] = [];
            if (r.myPub > 0) pubs.push([view.hasWife ? '나 공적연금' : '공적연금', r.myPub, PUB_MY, 'pubMy']);
            if (view.hasWife && r.wifePub > 0) pubs.push([`${wt} 공적연금`, r.wifePub, PUB_WIFE, 'pubWife']);
            if (r.housing > 0) pubs.push(['주택연금(비과세)', r.housing, HOUSE, 'housing']);
            // 연금 수입 표 — 보이는 해 중 한 번이라도 있는 항목만 (ⓘ 계산식은 선택한 해 기준)
            const pubCell = (v: number) => ({ top: v > 0 ? sm(mm(v)) : '–', topColor: v > 0 ? t.text : t.sub });
            const pubLines: YtLine[] = [];
            if (rows.some((rr) => rr.myPub > 0)) pubLines.push({ label: view.hasWife ? '나' : '공적연금', fk: r.myPub > 0 ? 'pubMy' : undefined, cells: rows.map((rr) => pubCell(rr.myPub)) });
            if (view.hasWife && rows.some((rr) => rr.wifePub > 0)) pubLines.push({ label: wt, fk: r.wifePub > 0 ? 'pubWife' : undefined, cells: rows.map((rr) => pubCell(rr.wifePub)) });
            if (rows.some((rr) => rr.housing > 0)) pubLines.push({ label: '주택연금', fk: r.housing > 0 ? 'housing' : undefined, cells: rows.map((rr) => pubCell(rr.housing)) });
            if (pubLines.length > 1) pubLines.push({ label: '합계', bold: true, strong: true, cells: rows.map((rr) => pubCell(rr.myPub + rr.wifePub + rr.housing)) });
            return (
              <>
                <SectionTitle right={
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                    <Pressable onPress={() => { tap(); setPer(per === 'm' ? 'y' : 'm'); }} style={[s.pvBtn, { backgroundColor: t.chip, marginRight: 4 }]}>
                      <Text style={[s.pvText, { color: t.text }]}>{per === 'm' ? '월간' : '연간'} ⇄</Text>
                    </Pressable>
                    <Pressable onPress={() => goYear(-1)} disabled={ySel <= 0} hitSlop={8} style={[s.arrow, { backgroundColor: t.chip, opacity: ySel <= 0 ? 0.35 : 1 }]}>
                      <Text style={[s.arrowT, { color: t.text }]}>‹</Text>
                    </Pressable>
                    <Pressable onPress={() => goYear(1)} disabled={ySel >= years.length - 1} hitSlop={8} style={[s.arrow, { backgroundColor: t.chip, opacity: ySel >= years.length - 1 ? 0.35 : 1 }]}>
                      <Text style={[s.arrowT, { color: t.text }]}>›</Text>
                    </Pressable>
                  </View>
                }>{r.y}년 자세히</SectionTitle>
                <Text style={[s.foot, { color: t.sub, marginTop: -4, marginBottom: 6 }]}>{ages(r.y, r.myAge, r.wifeAge)} · {per === 'm' ? '만원/월' : '만원/년'} · 명목(그해 실제 금액) · ⓘ 를 누르면 계산식{r.rec ? ` · 인출기록 ${r.rec}개월 반영` : ''}</Text>
                <Card>
                  <Text style={[s.dSec, { color: t.text, marginTop: 0 }]}>한눈에</Text>
                  <YearTable id="sum" sync={hsync} ys={years} selY={r.y} onPick={pickY} t={t} lines={[
                    { label: view.hasWife ? '내 나이' : '나이', cells: win.map((rr) => ({ top: rr.myAge != null ? `${rr.myAge}세` : '–', topColor: t.sub })) },
                    { label: '총 인출', cells: win.map((rr) => ({ top: sm(mm(rr.inc)) })) },
                    { label: '세금', cells: win.map((rr) => { const x = taxOf(rr); return { top: x > 0 ? `−${sm(mm(x))}` : '–', topColor: x > 0 ? t.up : t.sub }; }) },
                    { label: '세후', bold: true, strong: true, cells: win.map((rr) => ({ top: sm(mm(rr.inc - taxOf(rr))), topColor: '#16a34a' })) },
                    { label: '잔액', cells: win.map((rr) => ({ top: sm(fmtMan(rr.bal ? Object.values(rr.bal).reduce((x, y) => x + y, 0) : 0)), topColor: '#7c3aed' })) },
                  ]} />
                  <Text style={[s.dSec, { color: t.text }]}>계좌별 인출</Text>
                  {view.accounts.map((a) => {
                    const has = win.some((rr) => { const w = rr.w[a.id]; return (w ? w[0] + w[1] + w[2] : 0) > 0 || (rr.bal?.[a.id] ?? 0) > 0; });
                    if (!has) return null;
                    const f = fxOf(`acc:${a.id}`);
                    const on = !!f && fxOpen === `acc:${a.id}`;
                    const rtOf = (rr: WdYearRow) => { const ds = view.accounts.reduce((x, q) => x + (rr.w[q.id]?.[1] ?? 0), 0); const w = rr.w[a.id]; return ds > 0 && w ? rr.retireTax * w[1] / ds : 0; };
                    // 칸: 위 = 그해 인출, 아래 = 연말 잔액 — 안세공(비과세 원금)·퇴직금·연금세(세액공제분·수익)
                    const parts = (['안세공', '퇴직금', '연금세'] as const).map((k, pi) => ({ k, pi }))
                      .filter(({ pi }) => win.some((rr) => (rr.w[a.id]?.[pi] ?? 0) > 0 || (rr.balP?.[a.id]?.[pi] ?? 0) >= 5000));
                    const lines: YtLine[] = parts.map(({ k, pi }) => ({
                      label: k,
                      cells: win.map((rr) => { const o = rr.w[a.id]?.[pi] ?? 0; const bl = rr.balP?.[a.id]?.[pi] ?? 0; return { top: o > 0 ? sm(mm(o)) : '–', topColor: o > 0 ? t.text : t.sub, bot: bl >= 5000 ? sm(fmtMan(bl)) : undefined }; }),
                    }));
                    if (!parts.length) lines.push({ label: '잔액', cells: win.map((rr) => ({ top: '–', topColor: t.sub, bot: sm(fmtMan(rr.bal?.[a.id] ?? 0)) })) });
                    if (win.some((rr) => rtOf(rr) + (rr.w[a.id]?.[3] ?? 0) > 0)) lines.push({ label: '세금', cells: win.map((rr) => { const x = rtOf(rr) + (rr.w[a.id]?.[3] ?? 0); return { top: x > 0 ? `−${sm(mm(x))}` : '–', topColor: x > 0 ? t.up : t.sub }; }) });
                    if (parts.length > 1) lines.push({ label: '합계', bold: true, strong: true, cells: win.map((rr) => { const w = rr.w[a.id]; const o = w ? w[0] + w[1] + w[2] : 0; return { top: o > 0 ? sm(mm(o)) : '–', topColor: o > 0 ? t.text : t.sub, bot: sm(fmtMan(rr.bal?.[a.id] ?? 0)) }; }) });
                    return (
                      <View key={a.id} style={s.accBox}>
                        <Pressable disabled={!f} onPress={() => { tap(); setFxOpen(on ? null : `acc:${a.id}`); }} style={[s.kv, { marginBottom: 2 }]}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexShrink: 1 }}>
                            <View style={[s.dot, { backgroundColor: a.color }]} />
                            <Text style={[s.accTitle, { color: t.text }]} numberOfLines={1}>{a.name}{f ? ' ⓘ' : ''}</Text>
                          </View>
                        </Pressable>
                        {on ? <FxBox f={f!} t={t} /> : null}
                        <YearTable id={`acc:${a.id}`} sync={hsync} ys={years} selY={r.y} onPick={pickY} lines={lines} t={t} />
                      </View>
                    );
                  })}
                  <Text style={[s.small, { color: t.sub }]}>칸 위 = 그해 인출, 아래(보라) = 연말 잔액 · 안세공 = 세액공제 안 받은 원금(비과세) · 퇴직금 = 이연퇴직소득 · 연금세 = 세액공제분·운용수익 · 명목</Text>
                  {!view.accounts.some((a) => { const w = r.w[a.id]; return w && w[0] + w[1] + w[2] > 0; }) ? <Text style={[s.small, { color: t.sub }]}>이 해에는 계좌에서 꺼내는 돈이 없어요.</Text> : null}
                  {pubLines.length ? (
                    <>
                      <Text style={[s.dSec, { color: t.text }]}>연금 수입</Text>
                      <YearTable id="pub" sync={hsync} ys={years} selY={r.y} onPick={pickY} t={t} lines={pubLines}
                        fxKey={fxOpen} onFx={(k) => { tap(); setFxOpen(fxOpen === k ? null : k); }} />
                      {fxOpen && pubLines.some((x) => x.fk === fxOpen) && fxOf(fxOpen) ? <FxBox f={fxOf(fxOpen)!} t={t} /> : null}
                    </>
                  ) : null}
                  <Text style={[s.dSec, { color: t.text }]}>세금·보험료</Text>
                  <F fk="retireTax" k="퇴직소득세" v={mm(r.retireTax)} t={t} />
                  <F fk="pensionTax" k="연금소득세" v={mm(r.pensionTax)} t={t} />
                  {r.npTax > 0 || pubs.length ? <F fk="npTax" k="공적연금 소득세" v={mm(r.npTax)} t={t} /> : null}
                  {r.health > 0 || r.healthDep ? <F fk="health" k="건강보험료(장기요양 포함)" v={r.healthDep ? '피부양자 0' : mm(r.health)} t={t} /> : null}
                  <F fk="tax" k="합계" v={mm(tax)} color={t.up} t={t} bold />
                  <View style={[s.sep, { backgroundColor: t.line }]} />
                  <F fk="total" k="총 인출 (계좌+연금)" v={mm(r.inc)} t={t} bold />
                  <F fk="net" k="세후 실수령" v={mm(net)} color="#16a34a" t={t} bold />
                  <F fk="pv" k="오늘 돈 가치로" v={mm(net / r.infl)} color="#7c3aed" t={t} pv />
                  <Row k="연말 잔액 합계" v={fmtMan(r.bal ? Object.values(r.bal).reduce((x, y) => x + y, 0) : 0)} color="#7c3aed" t={t} />
                  {r.myUnmet + r.wifeUnmet > 100000 ? <Text style={[s.small, { color: t.up }]}>⚠️ 잔액이 모자라 {r.myUnmet > 100000 ? `본인 ${perW} ${mm(r.myUnmet)}` : ''}{r.myUnmet > 100000 && r.wifeUnmet > 100000 ? ', ' : ''}{r.wifeUnmet > 100000 ? `${wt} ${perW} ${mm(r.wifeUnmet)}` : ''}을 못 꺼냈어요</Text> : null}
                  {dcSum > 0 ? <Text style={[s.small, { color: t.sub }]}>퇴직소득세는 계좌별 퇴직금 인출액 비율로 나눠 표시했어요.</Text> : null}
                </Card>
              </>
            );
          })() : null}
          {view.cons.virtual || view.cons.my || view.cons.wife || view.isaRouting.length || view.accounts.some((a) => a.joinYear) ? (
            <Text style={[s.foot, { color: t.sub }]}>
              {view.cons.virtual ? '· 계좌 통합 화면의 가상 통합을 적용해 계산했어요.\n' : view.cons.my || view.cons.wife ? `· 인출 시작 때 연금계좌를 두 개(안세공·연금세)로 자동 통합해 계산했어요${view.cons.my && view.cons.wife ? '' : view.cons.my ? ' (본인)' : ` (${wt})`}.\n` : ''}
              {view.accounts.filter((a) => a.joinYear).map((a) => `· ${a.name}: ${a.joinYear}년에 그때 잔액으로 합류\n`).join('')}
              {view.isaRouting.map((x) => `· ${x.year}년 ${x.fromName} 만기 ${fmtMan(x.X)} → ${x.destName}\n`).join('')}
            </Text>
          ) : null}
        </>
      ) : null}

      <Pressable onPress={() => { tap(); setWeb(true); }} style={[s.webBtn, { borderColor: t.line, backgroundColor: t.card }]}>
        <Text style={[s.webText, { color: t.text }]}>계좌 통합 실제 실행·인출 준비·세율 설정 ›</Text>
        <Text style={[s.small, { color: t.sub, marginTop: 3 }]}>아직 웹 인출계획 화면에서 할 수 있어요</Text>
      </Pressable>

      <WdHelpSheet visible={tool === 'help'} onClose={() => setTool(null)} />
      <WdSettingsSheet visible={tool === 'set'} view={view} onClose={() => setTool(null)} onSaved={() => { setTool(null); load(); reload(); }} />
      <WdConsSheet visible={tool === 'cons'} onClose={() => setTool(null)} onSaved={() => { load(); reload(); }} onOpenWeb={() => setWeb(true)} />
      {sheet ? <WdPeriodSheet visible view={view} idx={sheet.idx} insertAt={sheet.insertAt} onClose={() => setSheet(null)} onSaved={() => { setSheet(null); load(); reload(); }} /> : null}
      <NumEdit cfg={numEdit} onClose={() => setNumEdit(null)} t={t} />
      <NameEdit cfg={nameEdit} onClose={() => setNameEdit(null)} t={t} />
      <WdCompare visible={!!cmp} scenarios={scens} initial={cmp ?? []} myBirthYear={view.myBirthYear} endAge={st.endAge} onClose={() => setCmp(null)} />
      <Modal visible={web} animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { setWeb(false); load(); }}>
        <View style={{ flex: 1, backgroundColor: t.bg }}>
          <View style={[s.webHead, { borderBottomColor: t.line }]}>
            <Text style={[s.popTitle, { color: t.text }]}>인출계획 (웹)</Text>
            <Pressable onPress={() => { setWeb(false); load(); reload(); }} hitSlop={10}><Text style={{ color: t.accent, fontSize: 16, fontWeight: '700' }}>닫기</Text></Pressable>
          </View>
          <WebPanel path="/?app=1&tab=withdrawal" label="인출계획" />
        </View>
      </Modal>
    </ScrollView>
  );
}

const s = StyleSheet.create({
  label: { fontSize: 14 },
  big: { fontSize: 38, fontWeight: '800', letterSpacing: -1, marginTop: 4 },
  unit: { fontSize: 18, fontWeight: '600' },
  small: { fontSize: 12.5 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 16, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, rowGap: 14 },
  tile: { width: '50%', paddingRight: 8 },
  tileV: { fontSize: 20, fontWeight: '800', marginTop: 3 },
  tileSub: { fontSize: 12, marginTop: 2 },
  warn: { borderRadius: 12, padding: 12, marginTop: 12 },
  warnText: { fontSize: 13.5, lineHeight: 20 },
  empty: { fontSize: 14, lineHeight: 21 },
  toolRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 20, paddingTop: 8, paddingBottom: 6 },
  toolTitle: { fontSize: 20, fontWeight: '800' },
  helpDot: { width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  helpQ: { fontSize: 13, fontWeight: '800' },
  toolBtn: { borderRadius: 999, borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
  toolBtnT: { fontSize: 13.5, fontWeight: '700' },
  legend: { flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap', paddingHorizontal: 20, paddingTop: 4, paddingBottom: 2 },
  legendT: { fontSize: 11.5 },
  pToggle: { alignSelf: 'center', paddingVertical: 8, paddingHorizontal: 16 },
  pToggleT: { fontSize: 13, fontWeight: '600' },
  pRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 13 },
  pTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  pTitle: { fontSize: 15, fontWeight: '700', flexShrink: 1 },
  badge: { fontSize: 12, fontWeight: '700', borderRadius: 6, paddingHorizontal: 7, paddingVertical: 2, overflow: 'hidden' },
  pAmt: { fontSize: 20, fontWeight: '800', marginTop: 6 },
  pUnit: { fontSize: 13.5, fontWeight: '600' },
  pSub: { fontSize: 13, marginTop: 4 },
  chev: { fontSize: 22, fontWeight: '300', width: 14, textAlign: 'center' },
  foot2: { fontSize: 12.5, paddingBottom: 10, lineHeight: 18 },
  setRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 13 },
  setK: { fontSize: 15, fontWeight: '600', flex: 1 },
  setV: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  seg: { flexDirection: 'row', borderRadius: 10, padding: 3 },
  segBtn: { flex: 1, borderRadius: 8, paddingVertical: 8, alignItems: 'center' },
  segBtnSm: { borderRadius: 8, paddingVertical: 6, paddingHorizontal: 16, alignItems: 'center' },
  segText: { fontSize: 14, fontWeight: '700' },
  arrow: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
  arrowT: { fontSize: 20, fontWeight: '700', marginTop: -2 },
  pvBtn: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  pvText: { fontSize: 13, fontWeight: '700' },
  axis: { position: 'absolute', width: 34, marginLeft: -17, textAlign: 'center', fontSize: 11 },
  info: { borderRadius: 12, padding: 12, marginTop: 10, gap: 6 },
  infoHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 2, gap: 8 },
  infoTitle: { fontSize: 15, fontWeight: '800' },
  kv: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  k: { fontSize: 13.5 },
  v: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  dot: { width: 9, height: 9, borderRadius: 5 },
  sep: { height: StyleSheet.hairlineWidth, marginVertical: 2 },
  accBox: { gap: 4, marginTop: 8 },   // 표 폭·왼쪽 위치를 한눈에 표와 같게 (세로줄 정렬)
  accTitle: { fontSize: 14, fontWeight: '700', flexShrink: 1 },
  tb: { borderRadius: 8, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  th: { fontSize: 11.5, fontWeight: '700' },
  td: { fontSize: 12, fontVariant: ['tabular-nums'] },
  tcell0: { justifyContent: 'center', paddingHorizontal: 7 },
  tcell: { width: COL_W, justifyContent: 'center', alignItems: 'flex-end', paddingHorizontal: 6 },
  tdS: { fontSize: 11, fontVariant: ['tabular-nums'] },
  foot: { fontSize: 12, marginHorizontal: 20, marginTop: 4, lineHeight: 18 },
  webBtn: { marginHorizontal: 16, marginTop: 18, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  webText: { fontSize: 15, fontWeight: '700' },
  webHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  dim: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', padding: 28 },
  pop: { borderRadius: 18, padding: 20 },
  popTitle: { fontSize: 17, fontWeight: '700' },
  popInput: { flex: 1, minWidth: 0, borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  help: { fontSize: 13, marginTop: 10, lineHeight: 19 },
  popBtn: { flex: 1, borderRadius: 12, paddingVertical: 13, alignItems: 'center' },
  owRow: { flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: StyleSheet.hairlineWidth, borderRadius: 10, padding: 10, marginTop: 6 },
  dd: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 9 },
  ddT: { fontSize: 15.5, fontWeight: '700' },
  ddArrow: { fontSize: 16 },
  icBtn: { width: 38, height: 38, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  icT: { fontSize: 16 },
  pick: { borderRadius: 18, padding: 18, maxHeight: '75%', width: '100%', maxWidth: 480, alignSelf: 'center' },
  pickRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 11 },
  check: { width: 16, fontSize: 16, fontWeight: '800' },
  mv: { paddingHorizontal: 6, paddingVertical: 6 },
  closeBtn: { borderRadius: 12, paddingVertical: 13, alignItems: 'center', marginTop: 12 },
  dSec: { fontSize: 13.5, fontWeight: '800', marginTop: 6 },
  fx: { borderLeftWidth: 3, borderRadius: 6, paddingVertical: 6, paddingHorizontal: 9, marginBottom: 6, gap: 3 },
  fxT: { fontSize: 12.5, lineHeight: 18 },
});
