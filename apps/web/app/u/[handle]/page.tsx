import { ProfileScreen } from '@/components/ProfileScreen';

export const metadata = {
  title: 'Creator — FlickBit',
  description: 'Creator profile on FlickBit',
};

export default async function ProfilePage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;
  return <ProfileScreen handle={decodeURIComponent(handle)} />;
}
