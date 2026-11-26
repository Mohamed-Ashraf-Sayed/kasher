import type { Metadata } from 'next';
import { Alexandria, IBM_Plex_Sans_Arabic } from 'next/font/google';
import './globals.css';

const alexandria = Alexandria({ variable: '--font-alexandria', subsets: ['arabic', 'latin'] });
const plex = IBM_Plex_Sans_Arabic({
  variable: '--font-plex',
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '600'],
});

export const metadata: Metadata = {
  title: 'VERO — الكاشير',
  description: 'نظام الكاشير والمخزون وطلبات الأونلاين لمحل VERO',
};

export default function RootLayout({ children }: LayoutProps<'/'>) {
  return (
    <html lang="ar" dir="rtl" className={`${alexandria.variable} ${plex.variable} h-full antialiased`}>
      <body className="min-h-full">{children}</body>
    </html>
  );
}
