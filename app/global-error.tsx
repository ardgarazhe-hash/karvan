'use client';
import './globals.css';
import './day.css';
import ErrorPage from '@/components/ErrorPage';
// Used only when the frame around every page breaks, so it brings its own.
export default function GlobalError({ error }: { error: Error }) { return <html lang="sq"><body><ErrorPage error={error} /></body></html>; }
