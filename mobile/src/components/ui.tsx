// 공통 UI 조각 — 카드, 숫자 줄, 상태 표시
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { useTheme } from '@/lib/theme';
import type { ReactNode } from 'react';

export function Card({ children, style }: { children: ReactNode; style?: ViewStyle }) {
  const t = useTheme();
  return <View style={[s.card, { backgroundColor: t.card, borderColor: t.line }, style]}>{children}</View>;
}

// 현재가치(오늘 돈 가치) 숫자 — 숫자 오른쪽 위에 작은 「오늘」 (명목 금액은 표시 없음)
export const PV_MARK = '오늘';
export function Pv({ children, style, numberOfLines, adjustsFontSizeToFit, on = true }: {
  children: ReactNode; style?: StyleProp<TextStyle>; numberOfLines?: number; adjustsFontSizeToFit?: boolean; on?: boolean;
}) {
  const t = useTheme();
  const f = StyleSheet.flatten(style) ?? {};
  if (!on) return <Text style={style} numberOfLines={numberOfLines} adjustsFontSizeToFit={adjustsFontSizeToFit}>{children}</Text>;
  const fs = f.fontSize ?? 14;
  const ms = Math.min(13, Math.max(8.5, Math.round(fs * 0.45 * 2) / 2));
  const { margin, marginTop, marginBottom, marginLeft, marginRight, marginVertical, marginHorizontal, ...txt } = f;   // 바깥 여백은 감싼 쪽으로
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', flexShrink: 1, margin, marginTop, marginBottom, marginLeft, marginRight, marginVertical, marginHorizontal } as ViewStyle}>
      <Text style={[txt, { flexShrink: 1 }]} numberOfLines={numberOfLines} adjustsFontSizeToFit={adjustsFontSizeToFit}>{children}</Text>
      <Text style={{ fontSize: ms, lineHeight: ms * 1.2, fontWeight: '800', color: (f.color as string) ?? t.sub, opacity: 0.6, marginLeft: 1.5, marginTop: Math.max(0, fs * 0.12) }}>{PV_MARK}</Text>
    </View>
  );
}

export function SectionTitle({ children, right }: { children: ReactNode; right?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={s.secRow}>
      <Text style={[s.sec, { color: t.text }]}>{children}</Text>
      {right}
    </View>
  );
}

export function Chip({ label, tone }: { label: string; tone?: 'accent' | 'plain' }) {
  const t = useTheme();
  const accent = tone === 'accent';
  return (
    <View style={[s.chip, { backgroundColor: accent ? t.accentSoft : t.chip }]}>
      <Text style={[s.chipText, { color: accent ? t.accent : t.sub }]}>{label}</Text>
    </View>
  );
}

export function Centered({ loading, message, action, onAction, link, onLink }: { loading?: boolean; message?: string; action?: string; onAction?: () => void; link?: string; onLink?: () => void }) {
  const t = useTheme();
  return (
    <View style={[s.center, { backgroundColor: t.bg }]}>
      {loading ? <ActivityIndicator color={t.accent} /> : null}
      {message ? <Text style={[s.msg, { color: t.sub }]}>{message}</Text> : null}
      {action && onAction ? (
        <Pressable onPress={onAction} style={({ pressed }) => [s.btn, { backgroundColor: t.accent, opacity: pressed ? 0.8 : 1 }]}>
          <Text style={s.btnText}>{action}</Text>
        </Pressable>
      ) : null}
      {link && onLink ? (
        <Pressable onPress={onLink} hitSlop={10}>
          <Text style={[s.link, { color: t.sub }]}>{link}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const s = StyleSheet.create({
  card: { borderRadius: 18, padding: 18, borderWidth: StyleSheet.hairlineWidth, marginHorizontal: 16, marginBottom: 12 },
  secRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 20, marginTop: 14, marginBottom: 8 },
  sec: { fontSize: 17, fontWeight: '700' },
  chip: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 5 },
  chipText: { fontSize: 13, fontWeight: '600' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 14 },
  msg: { fontSize: 15, textAlign: 'center', lineHeight: 22 },
  btn: { borderRadius: 12, paddingHorizontal: 22, paddingVertical: 12 },
  btnText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  link: { fontSize: 14, textDecorationLine: 'underline', marginTop: 6 },
});
