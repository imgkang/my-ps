// 하단 탭 — 아이폰 기본 탭바(NativeTabs)
import { NativeTabs } from 'expo-router/native-tabs';
import { PortfolioProvider } from '@/lib/usePortfolio';
import { useTheme } from '@/lib/theme';

export default function TabsLayout() {
  const t = useTheme();
  return (
    <PortfolioProvider>
      <NativeTabs tintColor={t.accent}>
        <NativeTabs.Trigger name="index">
          <NativeTabs.Trigger.Label>홈</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="portfolio">
          <NativeTabs.Trigger.Label>포트폴리오</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'chart.pie', selected: 'chart.pie.fill' }} />
        </NativeTabs.Trigger>
        <NativeTabs.Trigger name="plan">
          <NativeTabs.Trigger.Label>계획</NativeTabs.Trigger.Label>
          <NativeTabs.Trigger.Icon sf={{ default: 'calendar', selected: 'calendar.circle.fill' }} />
        </NativeTabs.Trigger>
      </NativeTabs>
    </PortfolioProvider>
  );
}
