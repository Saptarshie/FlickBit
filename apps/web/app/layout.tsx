import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import { QueryProvider } from '../src/lib/query';
import './globals.css';

export const metadata: Metadata = { title: 'FlickBit', description: 'Scroll. Play. Remix.', manifest: '/manifest.webmanifest' };
export const viewport: Viewport = {
  // No maximumScale: blocking pinch-zoom fails WCAG 1.4.4.
  width: 'device-width', initialScale: 1, viewportFit: 'cover', themeColor: '#151614',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
