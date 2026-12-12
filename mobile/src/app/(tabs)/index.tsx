// 포트폴리오 탭 — [요약 | 보유 종목 | 거래내역]
import { TabScreen } from '@/components/TabScreen';
import Summary from '@/screens/Summary';
import Holdings from '@/screens/Holdings';
import Trades from '@/screens/Trades';

export default function PortfolioTab() {
  return (
    <TabScreen
      title="포트폴리오"
      segments={[
        { key: 'summary', label: '요약', render: () => <Summary /> },
        { key: 'holdings', label: '보유 종목', render: () => <Holdings /> },
        { key: 'trades', label: '거래내역', render: () => <Trades /> },
      ]}
    />
  );
}
