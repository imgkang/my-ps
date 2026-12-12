// 계획 탭 — [적립계획 | 인출계획 | 인출기록]. 적립·인출계획은 앱 화면, 인출기록은 앱으로 옮기기 전까지 웹앱 화면을 띄움
import { TabScreen } from '@/components/TabScreen';
import { WebPanel } from '@/components/WebPanel';
import PlanAnnual from '@/screens/PlanAnnual';
import PlanWithdraw from '@/screens/PlanWithdraw';

export default function PlanTab() {
  return (
    <TabScreen
      title="계획"
      segments={[
        { key: 'annual', label: '적립계획', render: () => <PlanAnnual /> },
        { key: 'withdrawal', label: '인출계획', render: () => <PlanWithdraw /> },
        { key: 'wdrec', label: '인출기록', render: () => <WebPanel path="/?app=1&tab=wdrec" label="인출기록" /> },
      ]}
    />
  );
}
