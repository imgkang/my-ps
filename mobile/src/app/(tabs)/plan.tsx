// 계획 탭 — [연간 | 인출 | 인출기록] (앱 화면으로 옮기기 전까지는 웹앱의 해당 화면을 띄움)
import { TabScreen } from '@/components/TabScreen';
import { WebPanel } from '@/components/WebPanel';

export default function PlanTab() {
  return (
    <TabScreen
      title="계획"
      segments={[
        { key: 'annual', label: '연간', render: () => <WebPanel path="/?app=1&tab=annual" label="연간계획" /> },
        { key: 'withdrawal', label: '인출', render: () => <WebPanel path="/?app=1&tab=withdrawal" label="인출계획" /> },
        { key: 'wdrec', label: '인출기록', render: () => <WebPanel path="/?app=1&tab=wdrec" label="인출기록" /> },
      ]}
    />
  );
}
