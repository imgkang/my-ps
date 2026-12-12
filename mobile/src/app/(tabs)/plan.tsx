// 계획 탭 — [연간 | 인출 | 인출기록]. 연간은 앱 화면, 나머지는 앱으로 옮기기 전까지 웹앱 화면을 띄움
import { TabScreen } from '@/components/TabScreen';
import { WebPanel } from '@/components/WebPanel';
import PlanAnnual from '@/screens/PlanAnnual';

export default function PlanTab() {
  return (
    <TabScreen
      title="계획"
      segments={[
        { key: 'annual', label: '연간', render: () => <PlanAnnual /> },
        { key: 'withdrawal', label: '인출', render: () => <WebPanel path="/?app=1&tab=withdrawal" label="인출계획" /> },
        { key: 'wdrec', label: '인출기록', render: () => <WebPanel path="/?app=1&tab=wdrec" label="인출기록" /> },
      ]}
    />
  );
}
