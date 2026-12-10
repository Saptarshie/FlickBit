import { Suspense } from 'react';
import LoginScreen from '../../src/components/LoginScreen';

export const metadata = { title: 'Sign in — FlickBit' };

export default function LoginPage() {
  return (
    <Suspense fallback={<div style={{ minHeight: '100dvh', background: 'var(--fb-bg)' }} />}>
      <LoginScreen />
    </Suspense>
  );
}
