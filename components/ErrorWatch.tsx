'use client';
import { useEffect } from 'react';
import { reloadIfOld, reportError } from '@/lib/report';

/** On every page: reports faults that nothing else caught. Shows nothing. */
export default function ErrorWatch() {
  useEffect(() => {
    const failed = (reason: unknown, where = '') => {
      const e = reason instanceof Error ? reason : new Error(typeof reason === 'string' ? reason : (reason as { message?: string })?.message || '');
      if (!reloadIfOld(e)) reportError(e.message, (reason instanceof Error && e.stack) || where);
    };
    const error = (e: ErrorEvent) => failed(e.error || e.message, `${e.filename}:${e.lineno}`);
    const rejection = (e: PromiseRejectionEvent) => failed(e.reason);
    window.addEventListener('error', error);
    window.addEventListener('unhandledrejection', rejection);
    return () => { window.removeEventListener('error', error); window.removeEventListener('unhandledrejection', rejection); };
  }, []);
  return null;
}
