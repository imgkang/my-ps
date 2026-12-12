// 기록 탭 — [원금 | 배당 | 계좌] (앱 화면으로 옮기기 전까지는 웹앱의 해당 화면을 띄움)
import { TabScreen } from '@/components/TabScreen';
import { WebPanel } from '@/components/WebPanel';
import Deposits from '@/screens/Deposits';
import Records from '@/screens/Records';

export default function RecordsTab() {
  return (
    <TabScreen
      title="기록"
      segments={[
        { key: 'deposit', label: '원금', render: () => <Deposits /> },
        { key: 'dividend', label: '배당', render: () => <WebPanel path="/?app=1&tab=dividend" label="배당기록" /> },
        { key: 'records', label: '계좌', render: () => <Records /> },
      ]}
    />
  );
}
