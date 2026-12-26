'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { say, sayError, useLang } from '@/lib/language';

type Guide = { id: string; match_type: 'defect' | 'dtc'; match_value: string; steps_sq: string; steps_en: string; parts_sq: string; parts_en: string; active: boolean };
const blank: Guide = { id: '', match_type: 'dtc', match_value: '', steps_sq: '', steps_en: '', parts_sq: '', parts_en: '', active: true };

export default function RepairGuides() {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [guides, setGuides] = useState<Guide[]>([]);
  const [points, setPoints] = useState<string[]>([]);
  const [draft, setDraft] = useState<Guide | null>(null);
  const [query, setQuery] = useState('');
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const [g, p] = await Promise.all([supabase!.from('repair_guides').select('*').order('match_type').order('match_value'),
      supabase!.from('inspection_template_items').select('label').order('position')]);
    if (g.error) return setMsg(g.error.message);
    setGuides((g.data || []) as Guide[]); setPoints([...new Set((p.data || []).map(x => x.label as string))]);
  }, []);
  useEffect(() => { void load(); }, [load]);

  const save = async () => {
    if (!draft) return;
    const { id, match_type, steps_sq, steps_en, parts_sq, parts_en, active } = draft;
    const value = match_type === 'dtc' ? draft.match_value.trim().toUpperCase() : draft.match_value.trim();
    if (!value || !steps_sq.trim() || !steps_en.trim()) return setMsg(sq ? 'Plotësoni kodin ose defektin dhe hapat në të dyja gjuhët.' : 'Enter the code or defect, and the steps in both languages.');
    const body = { match_type, match_value: value, steps_sq, steps_en, parts_sq, parts_en, active };
    let error;
    if (id) ({ error } = await supabase!.from('repair_guides').update(body).eq('id', id));
    else {
      const { data: u } = await supabase!.auth.getUser();
      const p = await supabase!.from('profiles').select('organization_id').eq('id', u.user!.id).single();
      error = p.error || (await supabase!.from('repair_guides').insert({ ...body, organization_id: p.data!.organization_id })).error;
    }
    if (error) return setMsg(error.message);
    setDraft(null); setMsg(sq ? 'U ruajt.' : 'Saved.'); await load();
  };
  const remove = async (g: Guide) => {
    if (!confirm(sq ? 'Ta fshij këtë udhëzues?' : 'Delete this guide?')) return;
    const { error } = await supabase!.from('repair_guides').delete().eq('id', g.id);
    setMsg(error?.message || ''); await load();
  };
  const set = (patch: Partial<Guide>) => setDraft(d => d && { ...d, ...patch });
  const area = (key: 'steps_sq' | 'steps_en' | 'parts_sq' | 'parts_en', label: string) =>
    <label>{label}<textarea rows={4} value={draft![key]} onChange={e => set({ [key]: e.target.value })} /></label>;
  const shown = guides.filter(g => `${g.match_value} ${say(g.match_value, 'en')} ${g.steps_sq} ${g.steps_en}`.toLowerCase().includes(query.toLowerCase()));

  return <>
    <div className="page-heading"><div><h1>{sq ? 'Udhëzuesi i riparimit' : 'Repair guide'}</h1>
      <p>{sq ? 'Sistemi i përdor këta udhëzues për të vlerësuar defektet dhe kodet DTC. Kontrolloni udhëzuesit fillestarë para përdorimit.' : 'The system uses these guides to evaluate defects and DTC codes. Review the starter guides before relying on them.'}</p></div>
      <button className="primary-btn" onClick={() => { setMsg(''); setDraft(blank); }}>{sq ? 'Shto udhëzues' : 'Add guide'}</button></div>
    {msg && !draft && <p role="status">{sayError(msg, lang)}</p>}
    <div className="panel table-panel"><div className="list-toolbar"><div className="searchbox"><input value={query} onChange={e => setQuery(e.target.value)} placeholder={sq ? 'Kërko…' : 'Search…'} /></div></div>
      <div className="table-wrap"><table className="guide-table"><thead><tr><th>{sq ? 'Defekti / kodi' : 'Defect / code'}</th><th>{sq ? 'Hapat' : 'Steps'}</th><th>{sq ? 'Pjesët' : 'Parts'}</th><th /></tr></thead>
        <tbody>{shown.map(g => <tr key={g.id} style={{ opacity: g.active ? 1 : .5 }}><td><b>{say(g.match_value, lang)}</b></td><td>{sq ? g.steps_sq || g.steps_en : g.steps_en || g.steps_sq}</td><td>{sq ? g.parts_sq : g.parts_en || g.parts_sq}</td>
          <td><button className="text-btn" onClick={() => { setMsg(''); setDraft(g); }}>{sq ? 'Ndrysho' : 'Edit'}</button><button className="text-btn" onClick={() => void remove(g)}>{sq ? 'Fshi' : 'Delete'}</button></td></tr>)}
          {!shown.length && <tr><td colSpan={4} className="empty">{sq ? 'Asnjë udhëzues.' : 'No guides.'}</td></tr>}</tbody></table></div></div>
    {draft && <div className="modal-backdrop"><div className="modal" style={{ maxHeight: '90vh', overflow: 'auto' }}><div className="form-grid">
      <label>{sq ? 'Lloji' : 'Type'}<select value={draft.match_type} onChange={e => set({ match_type: e.target.value as Guide['match_type'], match_value: '' })}><option value="dtc">{sq ? 'Kod DTC' : 'DTC code'}</option><option value="defect">{sq ? 'Pikë kontrolli' : 'Checklist point'}</option></select></label>
      <label>{draft.match_type === 'dtc' ? (sq ? 'Kodi ose fillimi i tij (p.sh. P030)' : 'Code or its beginning (e.g. P030)') : (sq ? 'Pika e kontrollit' : 'Checklist point')}
        {draft.match_type === 'dtc' ? <input value={draft.match_value} onChange={e => set({ match_value: e.target.value })} />
          : <select value={draft.match_value} onChange={e => set({ match_value: e.target.value })}><option value="">—</option>{[...new Set([...points, draft.match_value].filter(Boolean))].map(p => <option key={p} value={p}>{say(p, lang)}</option>)}</select>}</label>
      {area('steps_sq', sq ? 'Hapat (shqip)' : 'Steps (Albanian)')}{area('steps_en', sq ? 'Hapat (anglisht)' : 'Steps (English)')}
      {area('parts_sq', sq ? 'Pjesët (shqip, një për rresht)' : 'Parts (Albanian, one per line)')}{area('parts_en', sq ? 'Pjesët (anglisht, e njëjta renditje)' : 'Parts (English, same order)')}
      <label style={{ display: 'flex', alignItems: 'center' }}><input type="checkbox" style={{ width: 'auto' }} checked={draft.active} onChange={e => set({ active: e.target.checked })} />{sq ? 'Aktiv' : 'Active'}</label>
    </div>{msg && <p role="alert">{sayError(msg, lang)}</p>}<div className="modal-actions"><button className="secondary-btn" onClick={() => setDraft(null)}>{sq ? 'Anulo' : 'Cancel'}</button><button className="primary-btn" onClick={() => void save()}>{sq ? 'Ruaj' : 'Save'}</button></div></div></div>}
  </>;
}
