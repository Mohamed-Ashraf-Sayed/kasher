import type { Metadata } from 'next';
import { Geist, Geist_Mono, IBM_Plex_Sans_Arabic } from 'next/font/google';
import './globals.css';

// No generated fallback face: it is Arial-based and would swallow the Arabic glyphs
// before the Arabic typeface gets a turn in the font stack.
const geist = Geist({ variable: '--font-geist', subsets: ['latin'], adjustFontFallback: false, fallback: [] });
const geistMono = Geist_Mono({ variable: '--font-geist-mono', subsets: ['latin'], adjustFontFallback: false, fallback: [] });
const plex = IBM_Plex_Sans_Arabic({
  variable: '--font-plex',
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600', '700'],
});

export const metadata: Metadata = {
  title: 'VERO — الكاشير',
  description: 'نظام الكاشير والمخزون وطلبات الأونلاين لمحل VERO',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="ar" dir="rtl" className={`${geist.variable} ${geistMono.variable} ${plex.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
