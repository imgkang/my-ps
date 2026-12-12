// 하단 탭 — 아이폰·안드로이드 기본 탭바(NativeTabs). 5칸: 포트폴리오 · 기록 · 계획 · 시장 · 설정
import { NativeTabs } from 'expo-router/native-tabs';
import { PortfolioProvider } from '@/lib/usePortfolio';
import { useTheme } from '@/lib/theme';

export default function TabsLayout() {
  const t = useTheme();
  return (
    <PortfolioProvider>
      <NativeTabs tintColor={t.accent}>
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Label>포트폴리오</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'chart.pie', selected: 'chart.pie.fill' }} md="pie_chart" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="records">
          <NativeTabs.Trigger.Label>기록</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'list.bullet.rectangle', selected: 'list.bullet.rectangle.fill' }} md="receipt_long" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="plan">
          <NativeTabs.Trigger.Label>계획</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'calendar', selected: 'calendar.circle.fill' }} md="event_note" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="market">
          <NativeTabs.Trigger.Label>시장</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'globe', selected: 'globe' }} md="public" />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="settings">
          <NativeTabs.Trigger.Label>설정</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'gearshape', selected: 'gearshape.fill' }} md="settings" />
        </NativeTabs.Trigger>
      </NativeTabs>
    </PortfolioProvider>
  );
}
