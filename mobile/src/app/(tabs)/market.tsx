// 시장 탭 — [NonK | KDeal] (별도 웹 화면을 띄움, 이후 앱 화면으로 옮김)
import { TabScreen } from '@/components/TabScreen';
import { WebPanel } from '@/components/WebPanel';

export default function MarketTab() {
  return (
    <TabScreen
      title="시장"
      segments={[
        { key: 'nonk', label: 'NonK', render: () => <WebPanel path="/NonK.html?app=1" label="NonK" /> },
        { key: 'kdeal', label: 'KDeal', render: () => <WebPanel path="/KDeal.html?app=1" label="KDeal" /> },
      ]}
    />
  );
}
