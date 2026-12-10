import { Screen } from '../../src/components/AppNav';
import ExploreScreen from '../../src/components/ExploreScreen';

export const metadata = { title: 'Explore — FlickBit' };

export default function ExplorePage() {
  return (
    <Screen title="Explore">
      <ExploreScreen />
    </Screen>
  );
}
