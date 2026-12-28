'use client';
import ErrorPage from '@/components/ErrorPage';
export default function PageError({ error }: { error: Error }) { return <ErrorPage error={error} />; }
