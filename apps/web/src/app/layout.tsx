import type { Metadata } from 'next';
import { IBM_Plex_Sans_Arabic, Inter } from 'next/font/google';
import Script from 'next/script';
import './globals.css';

// No generated fallback face: it is Arial-based and would swallow the Arabic glyphs
// before the Arabic typeface gets a turn in the font stack.
const inter = Inter({ variable: '--font-inter', subsets: ['latin'], adjustFontFallback: false, fallback: [] });
const plex = IBM_Plex_Sans_Arabic({
  variable: '--font-plex',
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600', '700'],
});

export const metadata: Metadata = {
  title: 'VERO — الكاشير',
  description: 'نظام الكاشير والمخزون وطلبات الأونلاين لمحل VERO',
};

// In development there must be no service worker: one left behind by an earlier production run on this
// address keeps answering with its saved scripts, so edits never show. This removes it and reloads once.
const dropServiceWorker = `
if ('serviceWorker' in navigator) navigator.serviceWorker.getRegistrations().then(async function (found) {
  if (!found.length) return;
  await Promise.all(found.map(function (registration) { return registration.unregister(); }));
  var names = await caches.keys();
  await Promise.all(names.filter(function (name) { return name.indexOf('vero-shell') === 0; }).map(function (name) { return caches.delete(name); }));
  if (!sessionStorage.getItem('vero.swDropped')) { sessionStorage.setItem('vero.swDropped', '1'); location.reload(); }
});`;

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="ar" dir="rtl" className={`${inter.variable} ${plex.variable} h-full antialiased`}>
      <body className="min-h-full">
        {process.env.NODE_ENV !== 'production' && (
          <Script id="drop-service-worker" strategy="beforeInteractive">
            {dropServiceWorker}
          </Script>
        )}
        {children}
      </body>
    </html>
  );
}
