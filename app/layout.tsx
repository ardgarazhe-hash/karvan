import type { Metadata } from 'next';
import './globals.css';
export const metadata: Metadata = { title: 'KARVAN | Fleet Control', description: 'Platforma KARVAN për menaxhimin e flotës · KARVAN fleet management platform' };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="sq"><body>{children}</body></html>; }
