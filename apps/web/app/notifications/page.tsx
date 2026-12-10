import { Screen } from '../../src/components/AppNav';
import NotificationsScreen from '../../src/components/NotificationsScreen';

export const metadata = { title: 'Activity — FlickBit' };

export default function NotificationsPage() {
  return (
    <Screen title="Activity">
      <NotificationsScreen />
    </Screen>
  );
}
