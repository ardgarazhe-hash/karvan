'use client';
import { useEffect } from 'react';
import { reloadIfOld, reportError } from '@/lib/report';
import { useLang } from '@/lib/language';
import LanguageSelect from './LanguageSelect';
import Logo from './Logo';

/** Shown instead of an empty page when a page breaks (with "error"), or does not exist. */
export default function ErrorPage({ error }: { error?: Error }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  useEffect(() => { if (error && !reloadIfOld(error)) reportError(error.message || error.name, error.stack); }, [error]);
  return <main className="error-page"><div className="module-card">
    <div className="error-brand"><Logo size={44} /><LanguageSelect /></div>
    <h1>{error ? (sq ? 'Diçka nuk funksionoi' : 'Something went wrong') : (sq ? 'Kjo faqe nuk ekziston' : 'This page does not exist')}</h1>
    <p>{error ? (sq ? 'Problemi u raportua. Ajo që keni ruajtur nuk humbet. Hapeni faqen përsëri; nëse nuk ndihmon, provoni pas pak minutash.' : 'The problem was reported. What you saved is not lost. Open the page again; if that does not help, try in a few minutes.')
      : (sq ? 'Kontrolloni lidhjen, ose kërkoni një të re nga KARVAN.' : 'Check the link, or ask KARVAN for a new one.')}</p>
    <div className="error-actions">{error && <button className="primary-btn" onClick={() => location.reload()}>{sq ? 'Hape përsëri' : 'Open again'}</button>}
      <a className={error ? 'secondary-btn' : 'primary-btn'} href="/">{sq ? 'Faqja kryesore' : 'Main page'}</a></div>
  </div></main>;
}
