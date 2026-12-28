import type { Metadata } from 'next';
import './globals.css';
import './day.css';
import { themeScript } from '@/lib/theme-script';
export const metadata: Metadata = { title: 'KARVAN | Fleet Control', description: 'Platforma KARVAN për menaxhimin e flotës · KARVAN fleet management platform' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="sq" suppressHydrationWarning><head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head><body>{children}</body></html>; }
