import type { Metadata, Viewport } from 'next';
import { Inter } from 'next/font/google';
import { PosProvider } from '@/components/PosProvider';
import { ServiceWorkerRegistrar } from '@/components/ServiceWorkerRegistrar';
import './globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-inter',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'AgriPOS Unified — Panay Feeds • Bodega Warehouse • Ponte Vegetables',
  description:
    'Unified multi-branch Point of Sale and Inventory system for Panay Feeds Store, Bodega Feeds Warehouse, and Ponte Fresh Vegetables Market.',
  appleWebApp: {
    capable: true,
    title: 'AgriPOS',
    statusBarStyle: 'default',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  viewportFit: 'cover',
  themeColor: '#ffffff',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={inter.variable}>
      <body className="antialiased">
        <ServiceWorkerRegistrar />
        <PosProvider>{children}</PosProvider>
      </body>
    </html>
  );
}
