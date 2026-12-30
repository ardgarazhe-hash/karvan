'use client';
import { useCallback, useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { sayError, useLang } from '@/lib/language';
import { readReport } from '@/lib/obd';

type FileRow = { id: string; file_name: string; mime_type: string | null; url?: string };
type Order = { id: string; vehicle_id: string };

/** Photos and the DTC report made after the repair. */
export default function JobFiles({ order, inspectionId, editable, checking, onReport, onCount }: { checking?: boolean; order: Order; inspectionId?: string | null; editable: boolean; onCount?: (count: { photos: number; reports: number }) => void; onReport?: (report: { km: number | null; codes: string[] }) => void }) {
  const [lang] = useLang();
  const sq = lang === 'sq';
  const [files, setFiles] = useState<FileRow[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const r = await supabase!.from('attachments').select('id,file_name,mime_type,storage_path').or(`work_order_id.eq.${order.id}${inspectionId ? `,inspection_id.eq.${inspectionId}` : ''}`).order('created_at');
    if (r.error) return setMsg(r.error.message);
    onCount?.({ photos: r.data!.filter(f => f.mime_type?.startsWith('image/')).length, reports: r.data!.filter(f => f.mime_type === 'application/pdf').length });
    setFiles(await Promise.all((r.data || []).map(async f => ({ ...f, url: (await supabase!.storage.from('inspection-reports').createSignedUrl(f.storage_path, 3600)).data?.signedUrl }))));
  }, [order.id, inspectionId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void load(); }, [load]);

  const upload = async (list: FileList) => {
    setBusy(true); setMsg(sq ? 'Po ngarkohet...' : 'Uploading...');
    try {
      const { data: u } = await supabase!.auth.getUser();
      const p = await supabase!.from('profiles').select('organization_id').eq('id', u.user!.id).single();
      if (p.error) throw p.error;
      let done = sq ? 'U ngarkua.' : 'Uploaded.';
      for (const file of Array.from(list)) {
        const path = `${p.data.organization_id}/${order.vehicle_id}/${order.id}/${crypto.randomUUID()}.${file.type === 'application/pdf' ? 'pdf' : file.type.split('/')[1] || 'jpg'}`;
        const up = await supabase!.storage.from('inspection-reports').upload(path, file, { contentType: file.type });
        if (up.error) throw up.error;
        const row = await supabase!.from('attachments').insert({ organization_id: p.data.organization_id, vehicle_id: order.vehicle_id, work_order_id: order.id, file_name: file.name, storage_path: path, mime_type: file.type, uploaded_by: u.user!.id });
        if (row.error) throw row.error;
        if (file.type === 'application/pdf') {
          const report = await readReport(file).catch(() => null);
          if (report) onReport?.({ km: report.km, codes: [...new Set(report.codes.map(c => c.code))] });
          done = !report ? (sq ? 'Raporti u ngarkua, por nuk u lexua dot. Shkruani kodet e mbetura me dorë.' : 'Report uploaded, but it could not be read. Enter the remaining codes by hand.')
            : !report.codes.length ? (sq ? 'Nuk u gjetën kode DTC. Krahasojeni me PDF-në dhe shkruani me dorë çdo kod të mbetur.' : 'No DTC codes found. Compare with the PDF and enter any remaining code by hand.')
            : (sq ? `Raporti u lexua. Kode të mbetura: ${report.codes.length}. Kontrollojini.` : `Report read. Remaining codes: ${report.codes.length}. Please check them.`);
        }
      }
      await load(); setMsg(done);
    } catch (e: any) { setMsg(e?.message || 'Error'); }
    setBusy(false);
  };
  const pick = (label: string, accept: string, multiple: boolean) => <label className="secondary-btn" style={{ position: 'relative', opacity: busy ? .5 : 1 }}>{label}
    <input type="file" accept={accept} multiple={multiple} disabled={busy} style={{ position: 'absolute', inset: 0, opacity: 0, cursor: 'pointer' }}
      onChange={e => { const input = e.target; if (input.files?.length) void upload(input.files).then(() => { input.value = ''; }); }} /></label>;

  if (!editable && !files.length) return null;
  return <div className="job-files">
    <strong>{editable ? checking ? (sq ? 'Fotot dhe raporti DTC' : 'Photos and DTC report') : (sq ? 'Fotot dhe raporti DTC pas riparimit' : 'Photos and DTC report after the repair') : (sq ? 'Fotot dhe raportet' : 'Photos and reports')}</strong>
    <div className="job-photos">{files.map(f => <a key={f.id} href={f.url} target="_blank" rel="noreferrer">
      {f.mime_type?.startsWith('image/') && f.url ? <img src={f.url} alt={f.file_name} /> : f.file_name}</a>)}</div>
    {editable && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
      {pick(sq ? 'Shto foto' : 'Add photos', 'image/jpeg,image/png,image/webp,image/heic,image/heif', true)}
      {pick(sq ? 'Ngarko raportin DTC (PDF)' : 'Upload DTC report (PDF)', 'application/pdf', false)}</div>}
    {msg && <p role="status">{sayError(msg, lang)}</p>}
  </div>;
}
