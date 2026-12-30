'use client';
import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { dateText, numberLocale, priorityText, sayError, useLang } from '@/lib/language';
import { localDay, partState, type JobPart } from '@/lib/stock';
import PartPicker, { emptyPart } from './PartPicker';

/** The parts of one job: in stock, incoming or still to be ordered. */
export default function JobParts({ orderId, admin, editable }: { orderId: string; admin: boolean; editable: boolean }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [rows, setRows] = useState<JobPart[] | null>(null);
  const [form, setForm] = useState(emptyPart);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    const { data, error } = await supabase!.rpc('job_parts_status', { p_order: orderId });
    if (error) setMsg(error.message); else setRows((data || []) as JobPart[]);
  }, [orderId]);
  useEffect(() => { void load(); }, [load]);

  const add = async () => {
    const description = form.stock?.name || [form.number.trim(), form.text.trim()].filter(Boolean).join(' - '), quantity = Number(form.quantity.replace(',', '.'));
    if (!description || !(quantity > 0)) return setMsg(sq ? 'Shkruani pjesën dhe sasinë.' : 'Enter the part and the quantity.');
    setBusy(true); setMsg('');
    const insert = async () => {
      const org = await supabase!.from('work_orders').select('organization_id').eq('id', orderId).single();
      return org.error ? org : supabase!.from('job_parts').insert({ organization_id: org.data.organization_id, work_order_id: orderId, description, quantity, priority: form.priority, part_id: form.stock?.id || null });
    };
    const { error } = admin ? await insert() : await supabase!.rpc('request_job_part', { p_order: orderId, p_part: description, p_quantity: quantity, p_stock: form.stock?.id || null, p_priority: form.priority });
    setBusy(false);
    if (error) return setMsg(error.message);
    setForm(emptyPart); await load();
  };
  const remove = async (row: JobPart) => {
    const { error } = admin ? await supabase!.from('job_parts').delete().eq('id', row.id) : await supabase!.rpc('withdraw_job_part', { p_part: row.id });
    if (error) setMsg(error.message); else await load();
  };

  if (!editable && !rows?.length) return null;
  return <section className="panel job-parts"><h2>{sq ? 'Pjesët e kësaj pune' : 'Parts for this job'} <span className="count">{rows?.length || 0}</span></h2>
    {rows?.length ? <ul className="line-list">{rows.map(r => { const s = partState(r.state, sq); return <li key={r.id}>
      <span><b>{r.quantity.toLocaleString(numberLocale(lang))} ×</b> {sq ? r.description : r.description_en || r.description}
        {(r.part_name || r.location || (r.state === 'incoming' && r.expected_at)) && <small>{[r.part_name !== r.description && r.part_name, r.location && `${sq ? 'Rafti' : 'Shelf'} ${r.location}`, r.state === 'incoming' && r.expected_at && `${sq ? 'Pritet më' : 'Expected'} ${dateText(localDay(r.expected_at), lang)}`].filter(Boolean).join(' · ')}</small>}</span>
      {r.priority !== 'normal' && r.state !== 'used' && <span className={`status ${r.priority === 'urgent' ? 'attention' : 'archived'}`}>{priorityText(r.priority, lang)}</span>}
      <span className={`status ${s.tone}`}>{s.label}</span>
      {editable && (admin ? r.state !== 'used' : r.state === 'asked') && <button type="button" className="text-btn" aria-label={`${sq ? 'Hiq' : 'Remove'}: ${r.description}`} onClick={() => void remove(r)}><Trash2 size={18} /></button>}</li>; })}</ul>
      : <p className="muted">{sq ? 'Asnjë pjesë.' : 'No parts.'}</p>}
    {editable && !admin && <p className="muted">{sq ? 'Pjesët që shtoni i shkojnë administratorit si kërkesë. Ato porositen pasi të konfirmohen dhe t’i pranojë klienti.' : 'Parts you add go to the admin as a request. They are ordered once they are confirmed and the client accepts them.'}</p>}
    {editable && <PartPicker draft={form} busy={busy} onChange={setForm} onAdd={() => void add()} label={admin ? (sq ? 'Shto pjesën' : 'Add part') : (sq ? 'Kërko pjesën' : 'Request the part')} />}
    {msg && <p role="status" className="form-error">{sayError(msg, lang)}</p>}
  </section>;
}
