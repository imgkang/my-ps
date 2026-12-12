// 기록 탭 — [원금 | 배당 | 계좌] (모두 앱 화면)
import { TabScreen } from '@/components/TabScreen';
import Deposits from '@/screens/Deposits';
import Dividends from '@/screens/Dividends';
import Records from '@/screens/Records';

export default function RecordsTab() {
  return (
    <TabScreen
      title="기록"
      segments={[
        { key: 'deposit', label: '원금', render: () => <Deposits /> },
        { key: 'dividend', label: '배당', render: () => <Dividends /> },
        { key: 'records', label: '계좌', render: () => <Records /> },
      ]}
    />
  );
}
