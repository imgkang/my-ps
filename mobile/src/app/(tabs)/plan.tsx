// 계획 탭 — [적립계획 | 인출계획 | 인출기록]. 모두 앱 화면 (인출기록은 웹과 별개로 새로 만든 월별 확정 기록)
import { TabScreen } from '@/components/TabScreen';
import PlanAnnual from '@/screens/PlanAnnual';
import PlanWithdraw from '@/screens/PlanWithdraw';
import WdRecords from '@/screens/WdRecords';

export default function PlanTab() {
  return (
    <TabScreen
      title="계획"
      segments={[
        { key: 'annual', label: '적립계획', render: () => <PlanAnnual /> },
        { key: 'withdrawal', label: '인출계획', render: () => <PlanWithdraw /> },
        { key: 'wdrec', label: '인출기록', render: () => <WdRecords /> },
      ]}
    />
  );
}
