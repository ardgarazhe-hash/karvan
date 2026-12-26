'use client';
import { useCallback, useEffect, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { say, sayError, useLang } from '@/lib/language';

type Item = { id: string; organization_id: string; template_id: string; category: string; label: string; position: number };

/** The admin adds and removes inspection points. Inspections that already exist keep their own points. */
export default function ChecklistEditor() {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [templates, setTemplates] = useState<{ id: string; name: string; organization_id: string }[]>([]);
  const [template, setTemplate] = useState('');
  const [items, setItems] = useState<Item[]>([]);
  const [form, setForm] = useState({ category: '', other: '', label: '' });
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [t, i] = await Promise.all([supabase!.from('inspection_templates').select('id,name,organization_id').order('name'), supabase!.from('inspection_template_items').select('*').order('position')]);
    const failed = t.error || i.error;
    if (failed) return setMsg(failed.message);
    setTemplates(t.data || []); setItems(i.data || []);
    setTemplate(x => x || t.data?.[0]?.id || '');
  }, []);
  useEffect(() => { void load(); }, [load]);

  const own = items.filter(i => i.template_id === template);
  const categories = [...new Set(own.map(i => i.category))];
  const add = async () => {
    const category = (form.category === '+' ? form.other : form.category).trim(), label = form.label.trim();
    if (!category || !label) return setMsg(sq ? 'Zgjidhni grupin dhe shkruani pikën.' : 'Choose a group and write the point.');
    if (own.some(i => i.label.toLowerCase() === label.toLowerCase())) return setMsg(sq ? 'Kjo pikë ekziston tashmë.' : 'This point already exists.');
    setBusy(true);
    const { error } = await supabase!.from('inspection_template_items').insert({ organization_id: templates.find(t => t.id === template)!.organization_id, template_id: template, category, label, position: Math.max(0, ...own.map(i => i.position)) + 1 });
    setBusy(false);
    if (error) return setMsg(error.message);
    setForm({ category, other: '', label: '' }); setMsg(sq ? 'Pika u shtua. Vlen për inspektimet e reja.' : 'Point added. It applies to new inspections.');
    await load();
  };
  const remove = async (i: Item) => {
    if (!window.confirm(sq ? `Të hiqet pika "${say(i.label, lang)}" nga inspektimet e reja?` : `Remove "${say(i.label, lang)}" from new inspections?`)) return;
    const { error } = await supabase!.from('inspection_template_items').delete().eq('id', i.id);
    setMsg(error ? error.message : sq ? 'Pika u hoq.' : 'Point removed.');
    await load();
  };

  return <div className="checklist-editor">
    {msg && <p role="status" className="notice">{sayError(msg, lang)}</p>}
    <section className="panel"><h2>{sq ? 'Shto një pikë' : 'Add a point'}</h2>
      <div className="form-grid">
        {templates.length > 1 && <label>{sq ? 'Lista e kontrollit' : 'Checklist'}<select value={template} onChange={e => setTemplate(e.target.value)}>{templates.map(t => <option key={t.id} value={t.id}>{say(t.name, lang)}</option>)}</select></label>}
        <label>{sq ? 'Grupi' : 'Group'}<select value={form.category} onChange={e => setForm({ ...form, category: e.target.value })}><option value="">—</option>{[...new Set([...categories, ...(form.category && form.category !== '+' ? [form.category] : [])])].map(c => <option key={c} value={c}>{say(c, lang)}</option>)}<option value="+">{sq ? 'Grup i ri…' : 'New group…'}</option></select></label>
        {form.category === '+' && <label>{sq ? 'Emri i grupit' : 'Group name'}<input value={form.other} maxLength={80} onChange={e => setForm({ ...form, other: e.target.value })} /></label>}
        <label>{sq ? 'Çfarë kontrollohet' : 'What is checked'}<input value={form.label} maxLength={160} onChange={e => setForm({ ...form, label: e.target.value })} /></label></div>
      <button type="button" className="primary-btn" disabled={busy || !template} onClick={() => void add()}>{sq ? 'Shto pikën' : 'Add point'}</button></section>
    <div className="checklist-groups">{categories.map(c => <section className="panel" key={c}><h2>{say(c, lang)} <span className="count">{own.filter(i => i.category === c).length}</span></h2>
      <ul className="line-list">{own.filter(i => i.category === c).map(i => <li key={i.id}><span>{say(i.label, lang)}</span>
        <button type="button" className="text-btn" aria-label={`${sq ? 'Hiq' : 'Remove'}: ${say(i.label, lang)}`} onClick={() => void remove(i)}><Trash2 size={18} /></button></li>)}</ul></section>)}</div>
  </div>;
}
