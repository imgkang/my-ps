// 설정 탭 — [계정 | 앱 설정] (앱 설정은 옮기기 전까지 웹 설정 화면)
import { TabScreen } from '@/components/TabScreen';
import { WebPanel } from '@/components/WebPanel';
import AccountView from '@/screens/AccountView';

export default function SettingsTab() {
  return (
    <TabScreen
      title="설정"
      segments={[
        { key: 'account', label: '계정', render: () => <AccountView /> },
        { key: 'app', label: '앱 설정', render: () => <WebPanel path="/?app=1&openSettings=1" label="설정" /> },
      ]}
    />
  );
}
