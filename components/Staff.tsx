'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { dateText, roleText, sayError, useLang } from '@/lib/language';

type Person = { id: string; name: string; email: string | null; role: string; active: boolean; last_sign_in: string | null; open_jobs: number; me: boolean };
type Invite = { id: string; name: string; email: string; role: string; expires_at: string };
const blank = { name: '', email: '', role: 'technician' };

/** Settings: who can use the app. The admin invites people, changes roles and removes access. */
export default function Staff() {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [data, setData] = useState<{ people: Person[]; invites: Invite[] } | null>(null);
  const [form, setForm] = useState(blank);
  const [edit, setEdit] = useState<{ id: string; name: string; role: string } | null>(null);
  const [ready, setReady] = useState<{ email: string; text: string } | null>(null);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await supabase!.rpc('staff_overview');
    if (r.error) return setMsg(r.error.message);
    setData(r.data as { people: Person[]; invites: Invite[] });
  }, []);
  useEffect(() => { void load(); }, [load]);

  const run = async (name: string, args: object, done: string) => {
    setBusy(true); setMsg('');
    const r = await supabase!.rpc(name, args);
    if (!r.error) await load();
    setBusy(false); setMsg(r.error ? r.error.message : done);
    return r;
  };
  const invite = async (who: typeof blank) => {
    setReady(null);
    const r = await run('invite_staff', { p_email: who.email, p_name: who.name, p_role: who.role }, '');
    if (r.error) return;
    const link = `${location.origin}/join/${r.data}`;
    setReady({ email: who.email.trim(), text: [sq ? `Përshëndetje ${who.name.trim()},` : `Hello ${who.name.trim()},`, sq ? 'Krijoni llogarinë tuaj në KARVAN Fleet Control këtu (lidhja vlen 7 ditë):' : 'Create your KARVAN Fleet Control account here (the link is valid for 7 days):', link].join('\n') });
    setForm(blank);
  };
  const change = async (p: Person, patch: Partial<Person>) => {
    const next = { ...p, ...patch };
    const r = await run('update_staff', { p_person: p.id, p_name: next.name, p_role: next.role, p_active: next.active }, sq ? 'U ruajt.' : 'Saved.');
    if (!r.error) setEdit(null);
  };
  const access = (p: Person) => {
    const jobs = p.open_jobs ? (sq ? ` Ka ${p.open_jobs} punë të hapura që duhen caktuar te dikush tjetër.` : ` They have ${p.open_jobs} open jobs that need someone else.`) : '';
    if (p.active && !confirm((sq ? `Të hiqet qasja për ${p.name}?` : `Remove access for ${p.name}?`) + jobs)) return;
    void change(p, { active: !p.active });
  };
  const roles = <><option value="technician">{roleText('technician', lang)}</option><option value="admin">{roleText('admin', lang)}</option></>;

  return <section className="panel staff">
    <h2>{sq ? 'Llogaritë e stafit' : 'Staff accounts'}</h2>
    {!data && !msg && <p>{sq ? 'Duke ngarkuar…' : 'Loading…'}</p>}
    {data && <ul className="line-list">
      {data.people.map(p => <li key={p.id}>{edit?.id === p.id ? <>
        <input aria-label={sq ? 'Emri' : 'Name'} value={edit.name} maxLength={120} onChange={e => setEdit({ ...edit, name: e.target.value })} />
        {!p.me && <select aria-label={sq ? 'Roli' : 'Role'} value={edit.role} onChange={e => setEdit({ ...edit, role: e.target.value })}>{p.role === 'viewer' && <option value="viewer">{roleText('viewer', lang)}</option>}{roles}</select>}
        <button type="button" className="primary-btn" disabled={busy} onClick={() => void change(p, { name: edit.name, role: edit.role })}>{sq ? 'Ruaj' : 'Save'}</button>
        <button type="button" className="secondary-btn" onClick={() => setEdit(null)}>{sq ? 'Anulo' : 'Cancel'}</button></> : <>
        <span><b>{p.name || '—'}</b>{p.me && (sq ? ' (ju)' : ' (you)')}<small>{p.email} · {p.last_sign_in ? `${sq ? 'Hyrja e fundit' : 'Last sign-in'} ${dateText(new Date(p.last_sign_in), lang)}` : (sq ? 'Nuk ka hyrë ende' : 'Has not signed in yet')}</small></span>
        <em className={`status ${p.active ? 'ready' : 'attention'}`}>{p.active ? roleText(p.role, lang) : (sq ? 'Pa qasje' : 'No access')}</em>
        {(p.me || p.role !== 'owner') && <button type="button" className="secondary-btn" onClick={() => setEdit({ id: p.id, name: p.name, role: p.role })}>{sq ? 'Ndrysho' : 'Edit'}</button>}
        {!p.me && p.role !== 'owner' && <button type="button" className="secondary-btn" disabled={busy} onClick={() => access(p)}>{p.active ? (sq ? 'Hiq qasjen' : 'Remove access') : (sq ? 'Rikthe qasjen' : 'Restore access')}</button>}</>}</li>)}
      {data.invites.map(i => { const old = new Date(i.expires_at) < new Date(); return <li key={i.id}>
        <span><b>{i.name}</b><small>{i.email} · {roleText(i.role, lang)} · {old ? (sq ? 'Ftesa ka skaduar' : 'Invitation expired') : `${sq ? 'Ftesa vlen deri më' : 'Invitation valid until'} ${dateText(new Date(i.expires_at), lang)}`}</small></span>
        <em className={`status ${old ? 'attention' : 'waiting'}`}>{sq ? 'I ftuar' : 'Invited'}</em>
        <button type="button" className="secondary-btn" disabled={busy} onClick={() => void invite(i)}>{sq ? 'Lidhje e re' : 'New link'}</button>
        <button type="button" className="secondary-btn" disabled={busy} onClick={() => { setReady(null); void run('cancel_invite', { p_invite: i.id }, sq ? 'Ftesa u anulua.' : 'Invitation cancelled.'); }}>{sq ? 'Anulo ftesën' : 'Cancel invitation'}</button></li>; })}
    </ul>}

    <h3>{sq ? 'Fto një person' : 'Invite someone'}</h3>
    <form noValidate onSubmit={e => { e.preventDefault(); void invite(form); }}>
      <div className="form-grid">
        <label>{sq ? 'Emri dhe mbiemri' : 'Full name'}<input value={form.name} maxLength={120} onChange={e => setForm({ ...form, name: e.target.value })} /></label>
        <label>Email<input type="email" value={form.email} onChange={e => setForm({ ...form, email: e.target.value })} /></label>
        <label>{sq ? 'Roli' : 'Role'}<select value={form.role} onChange={e => setForm({ ...form, role: e.target.value })}>{roles}</select></label>
      </div>
      <button type="submit" className="primary-btn" disabled={busy}>{sq ? 'Krijo ftesën' : 'Create invitation'}</button>
    </form>
    {ready && <div className="service-link">
      <textarea readOnly rows={4} aria-label={sq ? 'Mesazhi i ftesës' : 'Invitation message'} value={ready.text} onFocus={e => e.target.select()} />
      <div className="parts-actions">
        <button type="button" className="primary-btn" onClick={() => void navigator.clipboard.writeText(ready.text).then(() => setMsg(sq ? 'Mesazhi u kopjua.' : 'Message copied.'), () => setMsg(sq ? 'Zgjidhni mesazhin dhe kopjojeni.' : 'Select the message and copy it.'))}>{sq ? 'Kopjo mesazhin' : 'Copy message'}</button>
        <a className="secondary-btn" target="_blank" rel="noreferrer" href={`https://wa.me/?text=${encodeURIComponent(ready.text)}`}>WhatsApp</a>
        <a className="secondary-btn" href={`mailto:${encodeURIComponent(ready.email)}?subject=${encodeURIComponent('KARVAN Fleet Control')}&body=${encodeURIComponent(ready.text)}`}>Email</a>
      </div>
      <small>{sq ? 'Dërgojani vetëm këtij personi. Lidhja shfaqet vetëm tani.' : 'Send it only to this person. The link is only shown now.'}</small></div>}
    {msg && <p role="status">{sayError(msg, lang)}</p>}
  </section>;
}
