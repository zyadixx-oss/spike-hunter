import type { Metadata, Viewport } from 'next';
import { cookies } from 'next/headers';
import type { ReactNode } from 'react';
import { Shell } from '@/components/shell';
import { I18nProvider } from '@/lib/i18n';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'SPIKE HUNTER', template: '%s | SPIKE HUNTER' },
  description: 'تحليل مباشر لمؤشرات Boom وCrash من Deriv مع تداول ورقي. Live analysis of Deriv Boom & Crash indices, paper trading only.',
  applicationName: 'SPIKE HUNTER',
  appleWebApp: { capable: true, title: 'SPIKE HUNTER', statusBarStyle: 'black-translucent' },
  icons: { icon: [{ url: '/icon.svg', type: 'image/svg+xml' }, { url: '/icon-192.png', sizes: '192x192' }], apple: '/apple-touch-icon.png' },
};
export const viewport: Viewport = { themeColor: '#070B14', width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const lang = (await cookies()).get('lang')?.value === 'en' ? 'en' : 'ar';
  return (
    <html lang={lang} dir={lang === 'ar' ? 'rtl' : 'ltr'}>
      <body className="font-sans antialiased">
        <I18nProvider initial={lang}>
          <Shell>{children}</Shell>
        </I18nProvider>
      </body>
    </html>
  );
}
