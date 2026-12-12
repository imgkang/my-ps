// 배당기록 추가·수정 시트 — 웹 배당 입력과 같은 방식
//   종목 배당: 종목별 주당 배당금 × 계좌별 수량(기본: 지금 보유 수량)
//   기타 배당: 메모 + 계좌별 금액(마이너스 가능), 「현금에 반영 안 함」 선택
// 저장은 서버(/api/mypm/dividends)가 한 건 반영하고, 계좌 현금·거래내역도 함께 바꾼다
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { Alert } from '@/lib/alert';
import * as Haptics from 'expo-haptics';
import { accName } from '@/lib/accounts';
import { api, AuthError, type AppSettings, type DivRecordView, type Holding } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { won } from '@/lib/format';
import { useTheme, type Theme } from '@/lib/theme';

const pad = (x: number) => String(x).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const num = (v: string) => v.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');
const signed = (v: string) => { const neg = v.trim().startsWith('-') || v.trim().startsWith('−'); const d = v.replace(/[^\d]/g, ''); return (neg ? '-' : '') + d; };
const fmt = (v: string) => { if (!v || v === '-') return v; const [i, f] = v.split('.'); const n = Number(i) || 0; return (i.startsWith('-') ? '-' : '') + won(Math.abs(n)) + (f != null ? '.' + f : ''); };
const signWon = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '') + won(Math.abs(n));

interface Row { code: string; name: string }

// 새 기록 초안(예상 배당을 「수정해서 기록」할 때) — 날짜·종목별 주당·계좌별 수량을 미리 채움
export interface DivDraft { date: string; perShare: Record<string, number>; shares: Record<string, Record<string, number>> }

export function DividendEditor({ visible, rec, draft, accIds, holdings, settings, onClose, onSaved }: {
  visible: boolean;
  rec: DivRecordView | null; // null 이면 새 기록
  draft?: DivDraft | null;
  accIds: string[];          // 활성 계좌
  holdings: Holding[];
  settings: AppSettings;
  onClose: () => void;
  onSaved: (negative: { accId: string; cash: number }[]) => void;
}) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const [kind, setKind] = useState<'stock' | 'misc'>('stock');
  const [date, setDate] = useState('');
  const [ps, setPs] = useState<Record<string, string>>({});                       // 종목 → 주당 배당금
  const [shares, setShares] = useState<Record<string, Record<string, string>>>({}); // 종목 → 계좌 → 수량
  const [open, setOpen] = useState<Set<string>>(new Set());
  const [memo, setMemo] = useState('');
  const [misc, setMisc] = useState<Record<string, string>>({});
  const [skipCash, setSkipCash] = useState(false);
  const [busy, setBusy] = useState(false);

  const curQty = (code: string, accId: string) => Number(holdings.find((h) => h.code === code)?.accounts?.[accId]?.qty) || 0;
  // 표시할 종목: 지금 활성 계좌에 보유 중인 종목 + (수정 시) 기록에만 있는 종목
  const rows: Row[] = useMemo(() => {
    const out: Row[] = holdings
      .filter((h) => accIds.some((a) => (Number(h.accounts?.[a]?.qty) || 0) > 0))
      .map((h) => ({ code: h.code, name: h.name || h.code }));
    for (const code of Object.keys(rec?.shares ?? {}).concat(rec?.items.map((i) => i.code) ?? [], Object.keys(draft?.perShare ?? {}))) {
      if (!out.some((r) => r.code === code)) out.push({ code, name: rec?.items.find((i) => i.code === code)?.name || holdings.find((h) => h.code === code)?.name || code });
    }
    return out;
  }, [holdings, accIds, rec, draft]);

  useEffect(() => {
    if (!visible) return;
    setBusy(false);
    setOpen(new Set());
    setDate(rec ? (rec.date.length === 10 ? rec.date : rec.date + '-01') : draft?.date ?? today());
    setKind(rec?.misc ? 'misc' : 'stock');
    const p: Record<string, string> = {};
    const sh: Record<string, Record<string, string>> = {};
    for (const r of rows) {
      const stored = rec ? rec.shares[r.code] : draft?.shares[r.code];
      sh[r.code] = stored
        ? Object.fromEntries(Object.entries(stored).map(([a, q]) => [a, String(q)]))
        : Object.fromEntries(accIds.map((a) => [a, String(curQty(r.code, a))]));
      let v = rec ? rec.perShare[r.code] : draft?.perShare[r.code];
      if (v == null && rec && !rec.misc) { // 구버전 기록: 금액 ÷ 지금 수량으로 추정 (웹과 동일)
        const amt = rec.items.find((i) => i.code === r.code)?.amt ?? 0;
        const q = accIds.reduce((s, a) => s + curQty(r.code, a), 0);
        if (amt && q > 0) v = Math.round(amt / q);
      }
      p[r.code] = v ? String(v) : '';
    }
    setPs(p);
    setShares(sh);
    setMemo(rec?.memo ?? '');
    setMisc(Object.fromEntries(accIds.map((a) => [a, rec?.misc && rec.accounts[a] ? String(rec.accounts[a]) : ''])));
    setSkipCash(!!rec?.skipCash);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, rec, draft]);

  const qtySum = (code: string) => Object.values(shares[code] ?? {}).reduce((s, v) => s + (Number(v) || 0), 0);
  // 서버와 같은 계산: 계좌별 = Σ round(주당 × 수량)
  const accounts = useMemo(() => {
    const out: Record<string, number> = {};
    if (kind === 'misc') {
      for (const a of accIds) { const v = Math.round(Number(misc[a]) || 0); if (v) out[a] = v; }
      return out;
    }
    for (const r of rows) {
      const p = Number(ps[r.code]) || 0;
      if (!(p > 0) || !(qtySum(r.code) > 0)) continue;
      for (const [a, q] of Object.entries(shares[r.code] ?? {})) {
        const amt = Math.round(p * (Number(q) || 0));
        if (amt) out[a] = (out[a] || 0) + amt;
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, misc, ps, shares, rows, accIds]);
  const total = Object.values(accounts).reduce((s, v) => s + v, 0);

  // 계좌 현금 변화(수정이면 이전 기록과의 차이)
  const cashFx = useMemo(() => {
    const out: Record<string, number> = {};
    const add = (src: Record<string, number>, sign: number) => {
      for (const [a, v] of Object.entries(src)) if (accIds.includes(a) && v) out[a] = (out[a] || 0) + sign * v;
    };
    if (!(kind === 'misc' && skipCash)) add(accounts, 1);
    if (rec && !rec.skipCash) add(rec.accounts, -1);
    return Object.entries(out).filter(([, v]) => v);
  }, [accounts, rec, kind, skipCash, accIds]);

  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date));
  const canSave = validDate && !busy && (kind === 'stock' || memo.trim().length > 0);

  const run = async (fn: () => Promise<{ negative?: { accId: string; cash: number }[] }>) => {
    if (!token) return;
    setBusy(true);
    try {
      const r = await fn();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onSaved(r.negative ?? []);
    } catch (e) {
      if (e instanceof AuthError) { await signOut(); return; }
      Alert.alert('저장하지 못했어요', e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요');
    } finally {
      setBusy(false);
    }
  };
  const doSave = () => {
    if (!token) return;
    const head = rec ? { op: 'update' as const, id: rec.id, date } : { op: 'add' as const, date };
    if (kind === 'misc') {
      run(() => api.editDividend(token, { ...head, misc: { memo: memo.trim(), accounts }, skipCash }));
      return;
    }
    const stocksPerShare: Record<string, number> = {};
    const stocksShares: Record<string, Record<string, number>> = {};
    for (const r of rows) {
      const p = Number(ps[r.code]) || 0;
      if (!(p > 0) || !(qtySum(r.code) > 0)) continue;
      stocksPerShare[r.code] = p;
      stocksShares[r.code] = Object.fromEntries(Object.entries(shares[r.code] ?? {}).map(([a, q]) => [a, Number(q) || 0]));
    }
    run(() => api.editDividend(token, { ...head, stocksPerShare, stocksShares }));
  };
  const save = () => {
    if (!canSave) return;
    if (total === 0) {
      Alert.alert('배당금이 0원이에요', '그래도 저장할까요?', [{ text: '취소', style: 'cancel' }, { text: '저장', onPress: doSave }]);
      return;
    }
    doSave();
  };
  const remove = () => {
    if (!rec || !token) return;
    const fx = rec.skipCash ? [] : Object.entries(rec.accounts).filter(([a, v]) => v && accIds.includes(a));
    const msg = fx.length ? '계좌 현금에서 빠져요:\n' + fx.map(([a, v]) => `${accName(a, settings)} ${signWon(-v)}원`).join('\n') : '';
    Alert.alert(`${rec.date.replace(/-/g, '.')} 배당 기록을 삭제할까요?`, msg, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => run(() => api.editDividend(token, { op: 'delete', id: rec.id })) },
    ]);
  };

  const field = [s.input, { color: t.text, backgroundColor: t.card, borderColor: t.line }];
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.sub }]}>취소</Text></Pressable>
          <Text style={[s.headTitle, { color: t.text }]}>{rec ? '배당 수정' : '배당 추가'}</Text>
          <Pressable onPress={save} disabled={!canSave} hitSlop={10}>
            {busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.headBtn, { color: canSave ? t.accent : t.sub, fontWeight: '700', textAlign: 'right' }]}>저장</Text>}
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 18, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          {draft && !rec ? (
            <Text style={[s.note, { color: t.accent, backgroundColor: t.accentSoft }]}>예상 배당으로 미리 채웠어요. 실제 받은 금액과 다르면 고쳐서 저장하세요.</Text>
          ) : null}
          {!rec && !draft ? (
            <View style={[s.seg, { backgroundColor: t.line }]}>
              {([['stock', '종목 배당'], ['misc', '기타 (이자 등)']] as const).map(([k, l]) => (
                <Pressable key={k} onPress={() => { Haptics.selectionAsync().catch(() => {}); setKind(k); }} style={[s.segBtn, kind === k && { backgroundColor: t.card }]}>
                  <Text style={[s.segText, { color: kind === k ? t.text : t.sub }]}>{l}</Text>
                </Pressable>
              ))}
            </View>
          ) : null}
          <View>
            <Text style={[s.label, { color: t.sub }]}>받은 날짜</Text>
            <TextInput value={date} onChangeText={setDate} placeholder="2026-12-31" placeholderTextColor={t.sub}
              keyboardType="numbers-and-punctuation" maxLength={10} style={field} />
            {!validDate && date ? <Text style={[s.help, { color: t.up }]}>YYYY-MM-DD 형식으로 입력해 주세요</Text> : null}
          </View>

          {kind === 'stock' ? (
            <View>
              <Text style={[s.label, { color: t.sub }]}>종목별 주당 배당금 (원)</Text>
              {rows.length === 0 ? <Text style={[s.help, { color: t.sub }]}>보유 종목이 없어요</Text> : null}
              <View style={[s.box, { backgroundColor: t.card, borderColor: t.line }]}>
                {rows.map((r, k) => {
                  const q = qtySum(r.code);
                  const amt = Math.round((Number(ps[r.code]) || 0) * q);
                  const isOpen = open.has(r.code);
                  return (
                    <View key={r.code} style={[s.sRow, k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                      <View style={s.sTop}>
                        <View style={{ flex: 1 }}>
                          <Text style={[s.sName, { color: t.text }]} numberOfLines={1}>{r.name}</Text>
                          <Pressable onPress={() => setOpen((o) => { const n = new Set(o); n.has(r.code) ? n.delete(r.code) : n.add(r.code); return n; })} hitSlop={6}>
                            <Text style={[s.sSub, { color: t.accent }]}>{won(q)}주 {isOpen ? '▴' : '▾'}{amt ? <Text style={{ color: t.sub }}>{'  '}= {won(amt)}원</Text> : null}</Text>
                          </Pressable>
                        </View>
                        <TextInput value={fmt(ps[r.code] ?? '')} onChangeText={(v) => setPs((o) => ({ ...o, [r.code]: num(v) }))}
                          placeholder="0" placeholderTextColor={t.sub} keyboardType="decimal-pad" style={[field, s.psInput]} />
                      </View>
                      {isOpen ? (
                        <View style={s.qBox}>
                          {Array.from(new Set([...accIds, ...Object.keys(shares[r.code] ?? {})])).map((a) => (
                            <View key={a} style={s.qRow}>
                              <Text style={[s.qName, { color: t.sub }]} numberOfLines={1}>{accName(a, settings)}{accIds.includes(a) ? '' : ' (비활성)'}</Text>
                              <TextInput value={fmt(shares[r.code]?.[a] ?? '')} onChangeText={(v) => setShares((o) => ({ ...o, [r.code]: { ...o[r.code], [a]: num(v) } }))}
                                placeholder="0" placeholderTextColor={t.sub} keyboardType="decimal-pad" style={[field, s.qInput]} />
                            </View>
                          ))}
                          <Text style={[s.help, { color: t.sub, marginTop: 2 }]}>기본값은 지금 보유 수량이에요. 배당 기준일 수량과 다르면 고쳐 주세요.</Text>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            </View>
          ) : (
            <>
              <View>
                <Text style={[s.label, { color: t.sub }]}>메모</Text>
                <TextInput value={memo} onChangeText={setMemo} placeholder="예: 예수금 이자" placeholderTextColor={t.sub} style={field} maxLength={40} />
              </View>
              <View style={{ gap: 12 }}>
                <Text style={[s.label, { color: t.sub, marginBottom: 0 }]}>계좌별 금액 (원, 빼려면 앞에 -)</Text>
                {accIds.map((a) => (
                  <View key={a} style={s.accRow}>
                    <Text style={[s.accName, { color: t.text }]} numberOfLines={1}>{accName(a, settings)}</Text>
                    <TextInput value={fmt(misc[a] ?? '')} onChangeText={(v) => setMisc((o) => ({ ...o, [a]: signed(v) }))}
                      placeholder="0" placeholderTextColor={t.sub} keyboardType="numbers-and-punctuation" style={[field, s.accInput]} />
                  </View>
                ))}
              </View>
              <View style={[s.switchRow, { backgroundColor: t.card, borderColor: t.line }]}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.switchK, { color: t.text }]}>계좌 현금에 반영 안 함</Text>
                  <Text style={[s.help, { color: t.sub, marginTop: 2 }]}>이미 현금에 들어가 있는 금액이면 켜 주세요</Text>
                </View>
                <Switch value={skipCash} onValueChange={setSkipCash} />
              </View>
            </>
          )}

          <View style={[s.total, { borderTopColor: t.line }]}>
            <Text style={[s.totalK, { color: t.sub }]}>합계</Text>
            <Text style={[s.totalV, { color: t.text }]}>{signWon(total).replace(/^\+/, '')}원</Text>
          </View>
          <CashImpact rows={cashFx} settings={settings} t={t} edit={!!rec} />

          {rec ? (
            <Pressable onPress={remove} disabled={busy} style={[s.del, { borderColor: t.line, backgroundColor: t.card }]}>
              <Text style={[s.delText, { color: t.up }]}>이 기록 삭제</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

function CashImpact({ rows, settings, t, edit }: { rows: [string, number][]; settings: AppSettings; t: Theme; edit: boolean }) {
  if (!rows.length) return null;
  return (
    <View style={[s.fx, { backgroundColor: t.accentSoft }]}>
      <Text style={[s.fxTitle, { color: t.accent }]}>저장하면 계좌 현금이 {edit ? '이렇게 바뀌어요' : '늘어나요'}</Text>
      {rows.map(([a, v]) => (
        <View key={a} style={s.fxRow}>
          <Text style={[s.fxK, { color: t.text }]}>{accName(a, settings)}</Text>
          <Text style={[s.fxV, { color: v >= 0 ? t.up : t.down }]}>{signWon(v)}원</Text>
        </View>
      ))}
      <Text style={[s.help, { color: t.sub, marginTop: 4 }]}>거래내역에도 「배당입력(자동)」으로 남아요.</Text>
    </View>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 18, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  headTitle: { fontSize: 17, fontWeight: '700' },
  headBtn: { fontSize: 16, minWidth: 40 },
  note: { fontSize: 13.5, borderRadius: 10, padding: 10, overflow: 'hidden', fontWeight: '600' },
  seg: { flexDirection: 'row', borderRadius: 10, padding: 2 },
  segBtn: { flex: 1, borderRadius: 8, paddingVertical: 8, alignItems: 'center' },
  segText: { fontSize: 14, fontWeight: '700' },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  input: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17, fontVariant: ['tabular-nums'] },
  help: { fontSize: 13, marginTop: 6, lineHeight: 18 },
  box: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14 },
  sRow: { paddingVertical: 12 },
  sTop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  sName: { fontSize: 15, fontWeight: '600' },
  sSub: { fontSize: 13, fontWeight: '600', marginTop: 3, fontVariant: ['tabular-nums'] },
  psInput: { width: 110, textAlign: 'right', paddingVertical: 9, fontSize: 16 },
  qBox: { marginTop: 10, gap: 8 },
  qRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  qName: { flex: 1, fontSize: 14 },
  qInput: { width: 110, textAlign: 'right', paddingVertical: 7, fontSize: 15 },
  accRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  accName: { flex: 1, fontSize: 15, fontWeight: '600' },
  accInput: { width: 165, textAlign: 'right' },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, padding: 14 },
  switchK: { fontSize: 15, fontWeight: '600' },
  total: { flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  totalK: { fontSize: 15, fontWeight: '600' },
  totalV: { fontSize: 17, fontWeight: '800', fontVariant: ['tabular-nums'] },
  fx: { borderRadius: 12, padding: 12, gap: 6 },
  fxTitle: { fontSize: 14, fontWeight: '700' },
  fxRow: { flexDirection: 'row', justifyContent: 'space-between' },
  fxK: { fontSize: 14 },
  fxV: { fontSize: 14, fontWeight: '700', fontVariant: ['tabular-nums'] },
  del: { borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 14, alignItems: 'center', marginTop: 6 },
  delText: { fontSize: 16, fontWeight: '700' },
});
