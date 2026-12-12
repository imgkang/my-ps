// 매수·매도 시트 — 웹 거래 입력과 같은 규칙(저장은 서버 /api/mypm/trades 가 한 건 반영)
//   보유 종목을 누르면 그 종목으로, 「＋ 매수」로 열면 종목 검색부터
//   아래에 이 종목의 거래 내역(삭제 가능)
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { accName } from '@/lib/accounts';
import { Alert } from '@/lib/alert';
import { api, AuthError, type AppSettings, type Holding, type StockHit, type Trade } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { eok, won } from '@/lib/format';
import { pfRows } from '@/lib/portfolio';
import { signColor, useTheme } from '@/lib/theme';

const pad = (x: number) => String(x).padStart(2, '0');
const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const digits = (v: string) => v.replace(/[^\d]/g, '');

export function TradeSheet({ visible, code: initCode, holdings, prices, cash, trades, accIds, settings, onClose, onSaved }: {
  visible: boolean;
  code: string | null;                  // null 이면 새 종목(검색)
  holdings: Holding[];
  prices: Record<string, { price?: number; change?: number }>;
  cash: Record<string, number>;
  trades: Trade[];
  accIds: string[];                     // 활성 계좌
  settings: AppSettings;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTheme();
  const { token, signOut } = useAuth();
  const [code, setCode] = useState<string | null>(null);
  const [picked, setPicked] = useState<{ name: string; price: number } | null>(null); // 새 종목 시세
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<StockHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [type, setType] = useState<'buy' | 'sell'>('buy');
  const [acc, setAcc] = useState('');
  const [date, setDate] = useState('');
  const [qty, setQty] = useState('');
  const [price, setPrice] = useState('');
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const h = code ? holdings.find((x) => x.code === code) : undefined;
  const curPrice = (code && (prices[code]?.price ?? h?.price)) || picked?.price || 0;
  const name = h?.name || picked?.name || code || '';
  const held = (id: string) => Number(h?.accounts?.[id]?.qty) || 0;
  const sellAccs = accIds.filter((id) => held(id) > 0);
  const accChoices = type === 'sell' ? sellAccs : accIds;

  useEffect(() => {
    if (!visible) return;
    setCode(initCode); setPicked(null); setQ(''); setHits([]); setType('buy'); setQty(''); setDate(today()); setBusy(false);
    const hh = initCode ? holdings.find((x) => x.code === initCode) : undefined;
    const p = (initCode && (prices[initCode]?.price ?? hh?.price)) || 0;
    setPrice(p ? String(Math.round(p)) : '');
    // 기본 계좌: 그 종목을 가장 많이 가진 계좌 → 없으면 첫 계좌
    const best = accIds.slice().sort((a, b) => (Number(hh?.accounts?.[b]?.qty) || 0) - (Number(hh?.accounts?.[a]?.qty) || 0))[0];
    setAcc(best || '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, initCode]);

  useEffect(() => { if (!accChoices.includes(acc)) setAcc(accChoices[0] || ''); }, [type, code]); // eslint-disable-line react-hooks/exhaustive-deps

  // 종목 검색(입력 멈추고 0.3초 뒤)
  const onSearch = (v: string) => {
    setQ(v);
    if (timer.current) clearTimeout(timer.current);
    if (!v.trim() || !token) { setHits([]); return; }
    timer.current = setTimeout(async () => {
      setSearching(true);
      try { setHits(await api.searchStock(token, v.trim())); } catch { setHits([]); } finally { setSearching(false); }
    }, 300);
  };
  const pick = async (s: StockHit) => {
    Haptics.selectionAsync().catch(() => {});
    setCode(s.code); setHits([]); setQ('');
    const existing = holdings.find((x) => x.code === s.code);
    if (existing) { const p = prices[s.code]?.price ?? existing.price ?? 0; setPrice(p ? String(Math.round(p)) : ''); return; }
    setPicked({ name: s.name, price: 0 });
    if (!token) return;
    try {
      const info = await api.stockInfo(token, s.code);
      if (info) { setPicked({ name: s.name || info.name, price: info.price }); setPrice(String(Math.round(info.price))); }
    } catch { /* 시세 조회 실패 — 단가는 직접 입력 */ }
  };

  // 보유 종목(활성 계좌 수량 합계, 많은 순)
  const heldRows = useMemo(() => holdings
    .map((x) => ({ code: x.code, name: x.name || x.code, qty: accIds.reduce((sum, id) => sum + (Number(x.accounts?.[id]?.qty) || 0), 0) }))
    .filter((x) => x.qty > 0).sort((a, b) => b.qty * (prices[b.code]?.price ?? 0) - a.qty * (prices[a.code]?.price ?? 0)), [holdings, accIds, prices]);
  const nq = Number(qty) || 0, np = Number(price) || 0, total = nq * np;
  const curCash = Number(cash[acc]) || 0;
  const cashAfter = type === 'buy' ? curCash - total : curCash + total;
  const qtyAfter = type === 'buy' ? held(acc) + nq : held(acc) - nq;
  const warn = type === 'buy' && total > 0 && cashAfter < 0 ? `현금 부족 — 지금 ${won(curCash)}원`
    : type === 'sell' && nq > 0 && qtyAfter < 0 ? `수량 부족 — 지금 ${won(held(acc))}주` : '';
  const validDate = /^\d{4}-\d{2}-\d{2}$/.test(date) && !isNaN(Date.parse(date));
  const canSave = !!code && !!acc && validDate && nq > 0 && np > 0 && !warn && !busy;

  const run = async (fn: () => Promise<unknown>, done?: () => void) => {
    if (!token) return;
    setBusy(true);
    try {
      await fn();
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
      onSaved(); done?.();
    } catch (e) {
      if (e instanceof AuthError) { await signOut(); return; }
      Alert.alert('저장하지 못했어요', e instanceof Error ? e.message : '잠시 후 다시 시도해 주세요');
    } finally { setBusy(false); }
  };
  const save = () => {
    if (!canSave || !token || !code) return;
    run(() => api.editTrade(token, { op: 'add', type, accId: acc, code, date, qty: nq, price: np, ...(h ? {} : { name, newPrice: picked?.price || np }) }), () => setQty(''));
  };

  // 종목 정보(웹 종목 상세와 같은 항목) — 활성 계좌 합계 기준
  const info = useMemo(() => {
    if (!code) return null;
    const cashTot = accIds.reduce((s, id) => s + (Number(cash[id]) || 0), 0);
    const pf = pfRows(holdings, prices, accIds, cashTot);
    const r = pf.rows.find((x) => x.code === code);
    return r ? { r, n: pf.rows.length } : null;
  }, [code, holdings, prices, cash, accIds]);

  const list = useMemo(() => trades.filter((x) => x.code === code).sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 30), [trades, code]);
  const remove = (r: Trade) => {
    if (!token) return;
    const what = `${r.date} · ${accName(r.accId, settings)} · ${r.type === 'buy' ? '매수' : '매도'} ${won(r.qty)}주 × ${won(r.price)}원`;
    Alert.alert('이 거래를 삭제할까요?', `${what}\n\n보유 수량과 계좌 현금이 거래 전으로 돌아가요.`, [
      { text: '취소', style: 'cancel' },
      { text: '삭제', style: 'destructive', onPress: () => run(() => api.editTrade(token, { op: 'delete', id: r.id })) },
    ]);
  };

  const field = [s.input, { color: t.text, backgroundColor: t.card, borderColor: t.line }];
  const buyC = t.up, sellC = t.down;
  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={[s.head, { borderBottomColor: t.line }]}>
          <Pressable onPress={onClose} hitSlop={10}><Text style={[s.headBtn, { color: t.sub }]}>닫기</Text></Pressable>
          <View style={{ alignItems: 'center', flex: 1, paddingHorizontal: 8 }}>
            <Text style={[s.headTitle, { color: t.text }]} numberOfLines={1}>{code ? name : '매수 · 매도'}</Text>
            {code ? <Text style={[s.headSub, { color: t.sub }]}>{code}{curPrice ? ` · 현재가 ${won(curPrice)}원` : ''}</Text> : null}
          </View>
          <Pressable onPress={save} disabled={!canSave} hitSlop={10}>
            {busy ? <ActivityIndicator color={t.accent} /> : <Text style={[s.headBtn, { color: canSave ? t.accent : t.sub, fontWeight: '700', textAlign: 'right' }]}>저장</Text>}
          </Pressable>
        </View>
        <ScrollView contentContainerStyle={{ padding: 20, gap: 18, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
          {!code ? (
            <View>
              <Text style={[s.label, { color: t.sub }]}>종목 검색</Text>
              <TextInput value={q} onChangeText={onSearch} placeholder="종목명 또는 코드 (예: 나스닥, 133690)" placeholderTextColor={t.sub} style={field} autoFocus />
              {searching ? <ActivityIndicator style={{ marginTop: 10 }} color={t.accent} /> : null}
              {/* 검색 전에는 보유 종목을 바로 고를 수 있게(매도·추가 매수) */}
              {!q.trim() && heldRows.length ? (
                <>
                  <Text style={[s.label, { color: t.sub, marginTop: 16 }]}>보유 종목에서 고르기 (매수·매도)</Text>
                  <View style={[s.box, { backgroundColor: t.card, borderColor: t.line }]}>
                    {heldRows.map((r, k) => (
                      <Pressable key={r.code} onPress={() => pick({ code: r.code, name: r.name })} style={[s.hit, k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                        <Text style={[s.hitName, { color: t.text }]} numberOfLines={1}>{r.name}</Text>
                        <Text style={[s.hitCode, { color: t.sub }]}>{r.code} · {won(r.qty)}주</Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              ) : null}
              <View style={[s.box, { backgroundColor: t.card, borderColor: t.line, marginTop: 10 }, !hits.length && { display: 'none' }]}>
                {hits.map((x, k) => (
                  <Pressable key={x.code} onPress={() => pick(x)} style={[s.hit, k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                    <Text style={[s.hitName, { color: t.text }]} numberOfLines={1}>{x.name}</Text>
                    <Text style={[s.hitCode, { color: t.sub }]}>{x.code}{holdings.some((hh) => hh.code === x.code) ? ' · 보유 중' : ''}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : (
            <>
              {info ? (() => {
                const r = info.r;
                const gap = r.weight - r.buyWeight;
                const cell = (k: string, v: string, c?: string) => (
                  <View style={s.infoCell} key={k}>
                    <Text style={[s.infoK, { color: t.sub }]}>{k}</Text>
                    <Text style={[s.infoV, { color: c ?? t.text }]} numberOfLines={1} adjustsFontSizeToFit>{v}</Text>
                  </View>
                );
                return (
                  <View style={[s.sum, { backgroundColor: t.card, borderColor: t.line }]}>
                    <View style={s.infoGrid}>
                      {cell('평가금액', `${eok(r.value)}`)}
                      {cell('평가손익', r.profit == null ? '-' : `${r.profit >= 0 ? '+' : '−'}${eok(Math.abs(r.profit))} (${(r.rate ?? 0) >= 0 ? '+' : ''}${(r.rate ?? 0).toFixed(2)}%)`, r.profit == null ? undefined : signColor(t, r.profit))}
                      {cell('오늘', `${r.day >= 0 ? '+' : '−'}${eok(Math.abs(r.day))} (${r.changeRate >= 0 ? '+' : ''}${r.changeRate.toFixed(2)}%)`, signColor(t, r.day))}
                      {cell('보유 수량', `${won(r.qty)}주`)}
                      {cell('매입액', eok(r.cost))}
                      {cell('평균단가', `${won(Math.round(r.avg))}원`)}
                      {cell('비중 (현금 포함)', `${r.weight.toFixed(1)}%`)}
                      {cell('매입 비중', `${r.buyWeight.toFixed(1)}%`)}
                    </View>
                    <Text style={[s.infoNote, { color: t.sub }]}>
                      {Math.abs(gap) < 0.05 ? '평가 비중과 매입 비중이 같아요' : `평가 비중이 매입 비중보다 ${Math.abs(gap).toFixed(1)}%p ${gap > 0 ? '높아요 (많이 오름)' : '낮아요 (덜 오름)'}`}
                    </Text>
                  </View>
                );
              })() : null}

              <View style={[s.seg, { backgroundColor: t.line }]}>
                {(['buy', 'sell'] as const).map((k) => (
                  <Pressable key={k} onPress={() => { Haptics.selectionAsync().catch(() => {}); setType(k); }}
                    style={[s.segBtn, type === k && { backgroundColor: k === 'buy' ? buyC : sellC }]}>
                    <Text style={[s.segText, { color: type === k ? '#fff' : t.sub }]}>{k === 'buy' ? '매수' : '매도'}</Text>
                  </Pressable>
                ))}
              </View>

              <View>
                <Text style={[s.label, { color: t.sub }]}>계좌</Text>
                {accChoices.length === 0 ? <Text style={[s.help, { color: t.sub }]}>이 종목을 가진 계좌가 없어요</Text> : null}
                <View style={[s.box, { backgroundColor: t.card, borderColor: t.line }]}>
                  {accChoices.map((id, k) => {
                    const on = id === acc;
                    const a = h?.accounts?.[id];
                    return (
                      <Pressable key={id} onPress={() => { Haptics.selectionAsync().catch(() => {}); setAcc(id); }}
                        style={[s.accRow, k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                        <View style={[s.radio, { borderColor: on ? t.accent : t.line }]}>{on ? <View style={[s.radioDot, { backgroundColor: t.accent }]} /> : null}</View>
                        <View style={{ flex: 1 }}>
                          <Text style={[s.accName, { color: t.text }]}>{accName(id, settings)}</Text>
                          <Text style={[s.accMeta, { color: t.sub }]}>
                            {held(id) > 0 ? `${won(held(id))}주 · 평균 ${won(Number(a?.avgPrice) || 0)}원` : '보유 없음'} · 현금 {won(Number(cash[id]) || 0)}원
                          </Text>
                        </View>
                        {held(id) > 0 && curPrice && Number(a?.avgPrice) > 0 ? (() => {
                          const r = ((curPrice - Number(a?.avgPrice)) / Number(a?.avgPrice)) * 100;
                          return <Text style={[s.accRate, { color: signColor(t, r) }]}>{r >= 0 ? '+' : ''}{r.toFixed(2)}%</Text>;
                        })() : null}
                      </Pressable>
                    );
                  })}
                </View>
              </View>

              <View style={s.grid}>
                <View style={{ flex: 1 }}>
                  <Text style={[s.label, { color: t.sub }]}>수량 (주)</Text>
                  <TextInput value={qty ? won(Number(qty)) : ''} onChangeText={(v) => setQty(digits(v))} placeholder="0" placeholderTextColor={t.sub}
                    keyboardType="number-pad" style={[field, { textAlign: 'right' }]} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[s.label, { color: t.sub }]}>단가 (원)</Text>
                  <TextInput value={price ? won(Number(price)) : ''} onChangeText={(v) => setPrice(digits(v))} placeholder="0" placeholderTextColor={t.sub}
                    keyboardType="number-pad" style={[field, { textAlign: 'right' }]} />
                </View>
              </View>
              {type === 'sell' && held(acc) > 0 ? (
                <View style={s.quick}>
                  {[[0.25, '¼'], [0.5, '½'], [1, '전량']].map(([f, l]) => (
                    <Pressable key={String(l)} onPress={() => { Haptics.selectionAsync().catch(() => {}); setQty(String(Math.floor(held(acc) * Number(f)))); }} style={[s.qBtn, { borderColor: t.line, backgroundColor: t.card }]}>
                      <Text style={[s.qText, { color: t.text }]}>{l}</Text>
                    </Pressable>
                  ))}
                </View>
              ) : null}
              <View>
                <Text style={[s.label, { color: t.sub }]}>거래일</Text>
                <TextInput value={date} onChangeText={setDate} placeholder="2026-12-31" placeholderTextColor={t.sub} keyboardType="numbers-and-punctuation" maxLength={10} style={field} />
              </View>

              <View style={[s.sum, { backgroundColor: t.card, borderColor: t.line }]}>
                <View style={s.sumRow}><Text style={[s.sumK, { color: t.sub }]}>거래 금액</Text><Text style={[s.sumV, { color: t.text }]}>{won(total)}원</Text></View>
                <View style={s.sumRow}><Text style={[s.sumK, { color: t.sub }]}>거래 후 수량</Text><Text style={[s.sumV, { color: t.text }]}>{won(qtyAfter)}주</Text></View>
                <View style={s.sumRow}><Text style={[s.sumK, { color: t.sub }]}>거래 후 현금 ({type === 'buy' ? '감소' : '증가'})</Text><Text style={[s.sumV, { color: cashAfter < 0 ? t.up : t.text }]}>{won(cashAfter)}원</Text></View>
                {warn ? <Text style={[s.warn, { color: t.up }]}>⚠️ {warn}</Text> : null}
              </View>

              {list.length ? (
                <View>
                  <Text style={[s.label, { color: t.sub }]}>이 종목 거래 내역</Text>
                  <View style={[s.box, { backgroundColor: t.card, borderColor: t.line }]}>
                    {list.map((r, k) => (
                      <View key={r.id} style={[s.tRow, k > 0 && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line }]}>
                        <Text style={[s.tTag, { color: '#fff', backgroundColor: r.type === 'buy' ? buyC : sellC }]}>{r.type === 'buy' ? '매수' : '매도'}</Text>
                        <View style={{ flex: 1 }}>
                          <Text style={[s.tMain, { color: t.text }]}>{won(r.qty)}주 × {won(r.price)}원</Text>
                          <Text style={[s.accMeta, { color: t.sub }]}>{r.date.slice(2).replace(/-/g, '.')} · {accName(r.accId, settings)}</Text>
                        </View>
                        <Pressable onPress={() => remove(r)} disabled={busy} hitSlop={8}><Text style={[s.del, { color: t.sub }]}>삭제</Text></Pressable>
                      </View>
                    ))}
                  </View>
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const s = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, paddingTop: 16, paddingBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  headTitle: { fontSize: 17, fontWeight: '700' },
  headSub: { fontSize: 12.5, marginTop: 2, fontVariant: ['tabular-nums'] },
  headBtn: { fontSize: 16, minWidth: 40 },
  label: { fontSize: 14, fontWeight: '600', marginBottom: 8 },
  help: { fontSize: 13, marginBottom: 8 },
  input: { borderRadius: 12, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 12, fontSize: 17, fontVariant: ['tabular-nums'] },
  box: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14 },
  hit: { paddingVertical: 12 },
  hitName: { fontSize: 15, fontWeight: '600' },
  hitCode: { fontSize: 12.5, marginTop: 2 },
  seg: { flexDirection: 'row', borderRadius: 12, padding: 3 },
  segBtn: { flex: 1, borderRadius: 10, paddingVertical: 10, alignItems: 'center' },
  segText: { fontSize: 15, fontWeight: '800' },
  accRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  accName: { fontSize: 15, fontWeight: '600' },
  accMeta: { fontSize: 12.5, marginTop: 2, fontVariant: ['tabular-nums'] },
  accRate: { fontSize: 13, fontWeight: '700', fontVariant: ['tabular-nums'] },
  grid: { flexDirection: 'row', gap: 12 },
  quick: { flexDirection: 'row', gap: 8, marginTop: -8 },
  qBtn: { flex: 1, borderWidth: 1, borderRadius: 10, paddingVertical: 8, alignItems: 'center' },
  qText: { fontSize: 14, fontWeight: '700' },
  sum: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 8 },
  sumRow: { flexDirection: 'row', justifyContent: 'space-between' },
  sumK: { fontSize: 14 },
  sumV: { fontSize: 15, fontWeight: '700', fontVariant: ['tabular-nums'] },
  warn: { fontSize: 13.5, fontWeight: '700', marginTop: 2 },
  infoGrid: { flexDirection: 'row', flexWrap: 'wrap', rowGap: 10 },
  infoCell: { width: '50%', paddingRight: 8 },
  infoK: { fontSize: 12.5 },
  infoV: { fontSize: 15, fontWeight: '700', marginTop: 2, fontVariant: ['tabular-nums'] },
  infoNote: { fontSize: 12.5, marginTop: 2 },
  tRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 11 },
  tTag: { fontSize: 11.5, fontWeight: '800', borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, overflow: 'hidden' },
  tMain: { fontSize: 14.5, fontWeight: '600', fontVariant: ['tabular-nums'] },
  del: { fontSize: 13.5, fontWeight: '600' },
});
