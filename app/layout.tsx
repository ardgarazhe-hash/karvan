import type { Metadata } from 'next';
import './globals.css';
import './day.css';
import ErrorWatch from '@/components/ErrorWatch';
import { themeScript } from '@/lib/theme-script';
export const metadata: Metadata = { title: 'KARVAN | Fleet Control', description: 'Platforma KARVAN për menaxhimin e flotës · KARVAN fleet management platform', other: { google: 'notranslate' } };
// The app has both languages itself. A browser that translates the page changes it behind the app's back, and the page breaks.
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="sq" translate="no" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head><body><ErrorWatch />{children}</body></html>; }
