import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'KARVAN | Fleet Control', description: 'KARVAN technical fleet management platform' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="sq"><body>{children}</body></html>; }
