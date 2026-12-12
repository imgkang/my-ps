// 선택 칩 줄 — 「전체 …」 칩은 왼쪽에 고정, 나머지 칩만 옆으로 스크롤
//   AccountChips: 계좌 선택(포트폴리오 보유 종목·거래내역, 기록 원금·계좌 공통)
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import * as Haptics from 'expo-haptics';
import { accName } from '@/lib/accounts';
import { useTheme } from '@/lib/theme';

const tap = () => Haptics.selectionAsync().catch(() => {});

export function FilterChips({ allLabel, items, value, onChange }: {
  allLabel: string; items: (readonly [string, string])[]; value: string | null; onChange: (id: string | null) => void;
}) {
  const t = useTheme();
  const chip = (id: string | null, label: string) => {
    const on = id === value;
    return (
      <Pressable key={id ?? '__all'} onPress={() => { tap(); onChange(id); }}
        style={[s.chip, { backgroundColor: on ? t.accent : t.card, borderColor: on ? t.accent : t.line }]}>
        <Text style={[s.text, { color: on ? '#fff' : t.text }]} numberOfLines={1}>{label}</Text>
      </Pressable>
    );
  };
  return (
    <View style={s.row}>
      <View style={[s.fixed, { borderRightColor: t.line }]}>{chip(null, allLabel)}</View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flex: 1 }} contentContainerStyle={s.scroll}>
        {items.map(([id, label]) => chip(id, label))}
      </ScrollView>
    </View>
  );
}

export function AccountChips({ accIds, value, onChange, settings }: {
  accIds: string[]; value: string | null; onChange: (id: string | null) => void; settings: Parameters<typeof accName>[1];
}) {
  return <FilterChips allLabel="전체 계좌" items={accIds.map((id) => [id, accName(id, settings)] as const)} value={value} onChange={onChange} />;
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  fixed: { paddingLeft: 16, paddingRight: 8, borderRightWidth: StyleSheet.hairlineWidth },
  scroll: { paddingLeft: 8, paddingRight: 16, gap: 8 },
  chip: { borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, borderWidth: 1, maxWidth: 200 },
  text: { fontSize: 14, fontWeight: '600' },
});
