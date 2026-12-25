'use client';

import { useMemo, useState } from 'react';
import { Plus, Search, Pencil, Archive, RotateCcw, Users } from 'lucide-react';
import { sayError } from '@/lib/language';
import { useDrivers, type Driver } from '@/lib/db';

type Vehicle = { id: string | number; plate: string };

const emptyDriver = (): Omit<Driver, 'id'> => ({
  first_name: '',
  last_name: '',
  phone: '',
  email: '',
  license_number: '',
  license_category: '',
  license_expiry: '',
  hired_on: '',
  current_vehicle_id: '',
  status: 'active',
  notes: ''
});

export default function Drivers({ vehicles, lang }: { vehicles: Vehicle[]; lang: 'sq' | 'en' }) {
  const sq = lang === 'sq';
  const { drivers, add, update, archive, restore, error } = useDrivers();
  const [draft, setDraft] = useState<(Omit<Driver, 'id'> & { id?: string }) | null>(null);
  const [query, setQuery] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');

  const shown = useMemo(() => drivers.filter(d =>
    (showArchived ? d.status === 'archived' : d.status !== 'archived') &&
    `${d.first_name} ${d.last_name} ${d.phone} ${d.license_number} ${d.email}`
      .toLowerCase().includes(query.toLowerCase())
  ), [drivers, query, showArchived]);

  const set = (key: keyof Omit<Driver, 'id'>, value: string) => {
    setDraft(current => current ? { ...current, [key]: value } : current);
  };

  const save = async () => {
    if (!draft || !draft.first_name.trim() || !draft.last_name.trim()) {
      setMessage(sq ? 'Plotësoni emrin dhe mbiemrin.' : 'Enter first and last name.');
      return;
    }

    setSaving(true);
    setMessage('');

    const { id, ...values } = draft;
    const result = id
      ? await update(id, values)
      : await add(values);

    setSaving(false);

    if (result) {
      setMessage(result);
      return;
    }

    setDraft(null);
    setMessage(sq ? 'Të dhënat u ruajtën.' : 'Driver saved successfully.');
  };

  const edit = (driver: Driver) => setDraft({ ...driver });

  const archiveDriver = async (driver: Driver) => {
    if (!window.confirm(sq ? 'Të arkivohet ky shofer?' : 'Archive this driver?')) return;
    const result = await archive(driver.id);
    setMessage(result || (sq ? 'Shoferi u arkivua.' : 'Driver archived.'));
  };

  const restoreDriver = async (driver: Driver) => {
    const result = await restore(driver.id);
    setMessage(result || (sq ? 'Shoferi u rikthye.' : 'Driver restored.'));
  };

  const vehiclePlate = (id: string) =>
    vehicles.find(v => String(v.id) === id)?.plate || (sq ? 'Pa automjet' : 'Unassigned');

  return <>
    <div className="page-heading">
      <div>
        <div className="eyebrow">{sq ? 'PERSONELI I FLOTËS' : 'FLEET PERSONNEL'}</div>
        <h1>{sq ? 'Shoferët' : 'Drivers'}</h1>
        <p>{sq ? 'Regjistri qendror i shoferëve dhe dokumentacionit të tyre.' : 'Central register of drivers and their documentation.'}</p>
      </div>
      <button className="primary-btn" onClick={() => { setDraft(emptyDriver()); setMessage(''); }}>
        <Plus size={17}/>{sq ? 'Shto shofer' : 'Add driver'}
      </button>
    </div>

    {(message || error) && <div className="notice">
      <span>{sayError(message || error, lang)}</span>
      <button onClick={() => setMessage('')}>×</button>
    </div>}

    <div className="panel table-panel">
      <div className="list-toolbar">
        <div className="searchbox">
          <Search size={17}/>
          <input value={query} onChange={e => setQuery(e.target.value)}
            placeholder={sq ? 'Kërko shofer, telefon, patentë...' : 'Search driver, phone, license...'}/>
        </div>
        <button className="secondary-btn" onClick={() => setShowArchived(!showArchived)}>
          {showArchived ? (sq ? 'Shfaq aktivët' : 'Show active') : (sq ? 'Arkivi' : 'Archive')}
        </button>
        <span className="muted">{shown.length} {sq ? 'shoferë' : 'drivers'}</span>
      </div>

      <div className="table-wrap">
        <table>
          <thead><tr>
            <th>{sq ? 'Shoferi' : 'Driver'}</th>
            <th>{sq ? 'Telefoni' : 'Phone'}</th>
            <th>{sq ? 'Patenta' : 'License'}</th>
            <th>{sq ? 'Skadenca' : 'Expiry'}</th>
            <th>{sq ? 'Automjeti' : 'Vehicle'}</th>
            <th>{sq ? 'Statusi' : 'Status'}</th>
            <th>{sq ? 'Veprime' : 'Actions'}</th>
          </tr></thead>
          <tbody>
            {shown.length ? shown.map(driver => <tr key={driver.id}>
              <td><div className="vehicle-cell">
                <span className="vehicle-icon"><Users size={16}/></span>
                <span><b>{driver.first_name} {driver.last_name}</b><small>{driver.email || '—'}</small></span>
              </div></td>
              <td>{driver.phone || '—'}</td>
              <td><b>{driver.license_number || '—'}</b><small style={{ display: 'block', marginTop: 3 }}>{driver.license_category}</small></td>
              <td>{driver.license_expiry || '—'}</td>
              <td><span className="plate-cell">{vehiclePlate(driver.current_vehicle_id)}</span></td>
              <td><span className={`status ${driver.status === 'active' ? 'operational' : driver.status === 'inactive' ? 'maintenance' : 'attention'}`}>
                {driver.status === 'active' ? (sq ? 'Aktiv' : 'Active') : driver.status === 'inactive' ? (sq ? 'Joaktiv' : 'Inactive') : (sq ? 'Arkivuar' : 'Archived')}
              </span></td>
              <td>
                {driver.status === 'archived'
                  ? <button className="action-btn" title={sq ? 'Rikthe' : 'Restore'} onClick={() => restoreDriver(driver)}><RotateCcw size={15}/></button>
                  : <>
                    <button className="action-btn" title={sq ? 'Ndrysho' : 'Edit'} onClick={() => edit(driver)}><Pencil size={15}/></button>
                    <button className="action-btn danger" title={sq ? 'Arkivo' : 'Archive'} onClick={() => archiveDriver(driver)}><Archive size={15}/></button>
                  </>}
              </td>
            </tr>) : <tr><td colSpan={7} className="empty">{sq ? 'Nuk ka shoferë të regjistruar.' : 'No drivers registered.'}</td></tr>}
          </tbody>
        </table>
      </div>
    </div>

    {draft && <div className="modal-backdrop" onClick={() => setDraft(null)}>
      <div className="modal" onClick={e => e.stopPropagation()}>
        <div className="modal-head">
          <div><div className="eyebrow">{sq ? 'PERSONELI I FLOTËS' : 'FLEET PERSONNEL'}</div>
            <h2>{draft.id ? (sq ? 'Ndrysho shoferin' : 'Edit driver') : (sq ? 'Regjistro shofer' : 'Register driver')}</h2>
          </div>
          <button className="icon-btn" onClick={() => setDraft(null)}>×</button>
        </div>

        <div className="form-grid">
          <label>{sq ? 'Emri *' : 'First name *'}
            <input value={draft.first_name} onChange={e => set('first_name', e.target.value)} />
          </label>
          <label>{sq ? 'Mbiemri *' : 'Last name *'}
            <input value={draft.last_name} onChange={e => set('last_name', e.target.value)} />
          </label>
          <label>{sq ? 'Telefoni' : 'Phone'}
            <input type="tel" value={draft.phone} onChange={e => set('phone', e.target.value)} />
          </label>
          <label>Email
            <input type="email" value={draft.email} onChange={e => set('email', e.target.value)} />
          </label>
          <label>{sq ? 'Numri i patentës' : 'License number'}
            <input value={draft.license_number} onChange={e => set('license_number', e.target.value)} />
          </label>
          <label>{sq ? 'Kategoria e patentës' : 'License category'}
            <input placeholder="B, C, CE..." value={draft.license_category} onChange={e => set('license_category', e.target.value)} />
          </label>
          <label>{sq ? 'Skadenca e patentës' : 'License expiry'}
            <input type="date" value={draft.license_expiry} onChange={e => set('license_expiry', e.target.value)} />
          </label>
          <label>{sq ? 'Data e punësimit' : 'Hire date'}
            <input type="date" value={draft.hired_on} onChange={e => set('hired_on', e.target.value)} />
          </label>
          <label>{sq ? 'Automjeti i caktuar' : 'Assigned vehicle'}
            <select value={draft.current_vehicle_id} onChange={e => set('current_vehicle_id', e.target.value)}>
              <option value="">{sq ? 'Pa automjet' : 'Unassigned'}</option>
              {vehicles.map(v => <option key={v.id} value={String(v.id)}>{v.plate}</option>)}
            </select>
          </label>
          <label>{sq ? 'Statusi' : 'Status'}
            <select value={draft.status} onChange={e => set('status', e.target.value)}>
              <option value="active">{sq ? 'Aktiv' : 'Active'}</option>
              <option value="inactive">{sq ? 'Joaktiv' : 'Inactive'}</option>
            </select>
          </label>
          <label style={{ gridColumn: '1 / -1' }}>{sq ? 'Shënime' : 'Notes'}
            <input value={draft.notes} onChange={e => set('notes', e.target.value)} />
          </label>
        </div>

        {message && <p style={{ color: '#d49b72' }}>{sayError(message, lang)}</p>}
        <div className="modal-actions">
          <button className="secondary-btn" onClick={() => setDraft(null)}>{sq ? 'Anulo' : 'Cancel'}</button>
          <button className="primary-btn" onClick={save} disabled={saving}>{saving ? (sq ? 'Duke ruajtur...' : 'Saving...') : (sq ? 'Ruaj shoferin' : 'Save driver')}</button>
        </div>
      </div>
    </div>}
  </>;
}
