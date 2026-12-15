import { useCallback, useEffect, useRef, useState } from 'react';
import { api, ApiError, formatDateTime, formatPrice, today } from './api.js';

const PAGE_SIZE = 25;
const COLUMNS = [
  { key: 'material', label: 'Material' },
  { key: 'plant', label: 'Plant' },
  { key: 'description', label: 'Description' },
  { key: 'price', label: 'Price', num: true },
  { key: 'currency', label: 'Currency', sortable: false },
  { key: 'validFrom', label: 'Valid from' },
  { key: 'lastChangedAt', label: 'Last changed' },
];

export default function App() {
  const [me, setMe] = useState(undefined); // undefined = loading, null = signed out
  const [notice, setNotice] = useState('');

  useEffect(() => {
    api('/api/me')
      .then(setMe)
      .catch((e) => {
        setMe(null);
        if (e.status !== 401) setNotice(e.message);
      });
  }, []);

  const signedOut = useCallback((message) => {
    setMe(null);
    setNotice(message || '');
  }, []);

  if (me === undefined) return <div className="center muted">Loading…</div>;
  if (!me) return <SignIn notice={notice} />;
  return <PricesPage me={me} onSignedOut={signedOut} />;
}

function SignIn({ notice }) {
  return (
    <main className="center">
      <div className="card signin">
        <h1>Material prices</h1>
        <p className="muted">Maintain the material price table in SAP.</p>
        {notice && <p className="alert">{notice}</p>}
        <a className="btn primary" href="/auth/login">Sign in with your company Google account</a>
      </div>
    </main>
  );
}

function PricesPage({ me, onSignedOut }) {
  const canEdit = me.role === 'editor';
  const allPlants = me.plants.includes('*');
  const [query, setQuery] = useState({ search: '', plant: '', sort: 'material', dir: 'asc', page: 1 });
  const [searchText, setSearchText] = useState('');
  const [data, setData] = useState({ items: [], total: 0 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [toast, setToast] = useState(null);
  const [editing, setEditing] = useState(null); // {mode:'create'} | {mode:'edit', row}
  const [deleting, setDeleting] = useState(null);
  const [history, setHistory] = useState(null);

  const handleError = useCallback(
    (e) => {
      if (e instanceof ApiError && e.status === 401) onSignedOut('Your session has ended. Please sign in again.');
      return e.message;
    },
    [onSignedOut],
  );

  const showToast = (message, kind = 'ok') => {
    setToast({ message, kind, id: Date.now() });
  };
  useEffect(() => {
    if (!toast) return undefined;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    const params = new URLSearchParams({ sort: query.sort, dir: query.dir, page: String(query.page), pageSize: String(PAGE_SIZE) });
    if (query.search) params.set('search', query.search);
    if (query.plant) params.set('plant', query.plant);
    try {
      setData(await api(`/api/prices?${params}`));
    } catch (e) {
      setLoadError(handleError(e));
    } finally {
      setLoading(false);
    }
  }, [query, handleError]);

  useEffect(() => {
    load();
  }, [load]);

  // Search as you type, after a short pause.
  useEffect(() => {
    const t = setTimeout(() => setQuery((q) => (q.search === searchText.trim() ? q : { ...q, search: searchText.trim(), page: 1 })), 350);
    return () => clearTimeout(t);
  }, [searchText]);

  const sortBy = (key) =>
    setQuery((q) => ({ ...q, sort: key, dir: q.sort === key && q.dir === 'asc' ? 'desc' : 'asc', page: 1 }));

  const signOut = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      onSignedOut('You have signed out.');
    }
  };

  const pages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const from = data.total ? (query.page - 1) * PAGE_SIZE + 1 : 0;
  const to = Math.min(query.page * PAGE_SIZE, data.total);

  return (
    <>
      <header className="topbar">
        <div className="brand">Material prices</div>
        <div className="user">
          <span>{me.email}</span>
          <span className={`badge ${canEdit ? 'edit' : ''}`}>{canEdit ? 'Editor' : 'Read only'}</span>
          <span className="muted small">Plants: {allPlants ? 'all' : me.plants.join(', ')}</span>
          <button className="btn ghost" onClick={signOut}>Sign out</button>
        </div>
      </header>

      <main className="page">
        <div className="toolbar">
          <input
            type="search"
            placeholder="Search material or description"
            value={searchText}
            maxLength={40}
            onChange={(e) => setSearchText(e.target.value)}
            aria-label="Search"
          />
          <select value={query.plant} onChange={(e) => setQuery((q) => ({ ...q, plant: e.target.value, page: 1 }))} aria-label="Plant">
            <option value="">All my plants</option>
            {(allPlants ? [] : me.plants).map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          {allPlants && (
            <PlantFilter onApply={(p) => setQuery((q) => ({ ...q, plant: p, page: 1 }))} />
          )}
          <span className="spacer" />
          <button className="btn" onClick={load} disabled={loading}>Refresh</button>
          {canEdit && (
            <button className="btn primary" onClick={() => setEditing({ mode: 'create' })}>New entry</button>
          )}
        </div>

        {loadError && <p className="alert">{loadError}</p>}

        <div className="tablewrap">
          <table>
            <thead>
              <tr>
                {COLUMNS.map((c) => (
                  <th key={c.key} className={c.num ? 'num' : ''}>
                    {c.sortable === false ? (
                      c.label
                    ) : (
                      <button className="sort" onClick={() => sortBy(c.key)} aria-label={`Sort by ${c.label}`}>
                        {c.label}
                        {query.sort === c.key ? (query.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                      </button>
                    )}
                  </th>
                ))}
                <th aria-label="Actions" />
              </tr>
            </thead>
            <tbody>
              {data.items.map((r) => (
                <tr key={r.id}>
                  <td data-l="Material"><strong>{r.material}</strong></td>
                  <td data-l="Plant">{r.plant}</td>
                  <td data-l="Description">{r.description}</td>
                  <td data-l="Price" className="num">{formatPrice(r.price)}</td>
                  <td data-l="Currency">{r.currency}</td>
                  <td data-l="Valid from">{r.validFrom}</td>
                  <td data-l="Last changed" className="small">
                    {formatDateTime(r.lastChangedAt)}
                    <div className="muted">{r.lastChangedBy}</div>
                  </td>
                  <td className="actions">
                    <button className="btn sm" onClick={() => setHistory(r)}>History</button>
                    {canEdit && <button className="btn sm" onClick={() => setEditing({ mode: 'edit', row: r })}>Edit</button>}
                    {canEdit && <button className="btn sm danger" onClick={() => setDeleting(r)}>Delete</button>}
                  </td>
                </tr>
              ))}
              {!loading && !data.items.length && !loadError && (
                <tr>
                  <td colSpan={COLUMNS.length + 1} className="empty">
                    {query.search || query.plant ? 'No entries match your search.' : 'No entries yet.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          {loading && <div className="loading">Loading from SAP…</div>}
        </div>

        <div className="pager">
          <span className="muted">{data.total ? `${from}–${to} of ${data.total}` : ''}</span>
          <button className="btn sm" disabled={query.page <= 1 || loading} onClick={() => setQuery((q) => ({ ...q, page: q.page - 1 }))}>Previous</button>
          <span>Page {query.page} of {pages}</span>
          <button className="btn sm" disabled={query.page >= pages || loading} onClick={() => setQuery((q) => ({ ...q, page: q.page + 1 }))}>Next</button>
        </div>
      </main>

      <Modal open={!!editing} title={editing?.mode === 'create' ? 'New entry' : `Edit ${editing?.row?.material ?? ''}`} onClose={() => setEditing(null)}>
        {editing && (
          <EditForm
            key={editing.mode + (editing.row?.id || '')}
            mode={editing.mode}
            row={editing.row}
            me={me}
            onCancel={() => setEditing(null)}
            onSaved={(msg) => {
              setEditing(null);
              showToast(msg);
              load();
            }}
            onConflict={(msg) => {
              setEditing(null);
              showToast(msg, 'warn');
              load();
            }}
            handleError={handleError}
          />
        )}
      </Modal>

      <Modal open={!!deleting} title="Delete entry" onClose={() => setDeleting(null)}>
        {deleting && (
          <DeleteConfirm
            row={deleting}
            onCancel={() => setDeleting(null)}
            onDone={(msg, kind) => {
              setDeleting(null);
              showToast(msg, kind);
              load();
            }}
            handleError={handleError}
          />
        )}
      </Modal>

      <Modal open={!!history} title={`Change history: ${history?.material ?? ''} / ${history?.plant ?? ''}`} onClose={() => setHistory(null)} wide>
        {history && <History row={history} handleError={handleError} />}
      </Modal>

      {toast && (
        <div key={toast.id} className={`toast ${toast.kind}`} role="status">
          {toast.message}
        </div>
      )}
    </>
  );
}

function PlantFilter({ onApply }) {
  const [v, setV] = useState('');
  return (
    <input
      className="plant"
      placeholder="Plant"
      maxLength={4}
      value={v}
      aria-label="Filter by plant code"
      onChange={(e) => {
        const val = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
        setV(val);
        if (val.length === 4 || val.length === 0) onApply(val);
      }}
    />
  );
}

function Modal({ open, title, onClose, children, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      className={wide ? 'wide' : ''}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <div className="dhead">
        <h2>{title}</h2>
        <button className="icon" aria-label="Close" onClick={onClose}>×</button>
      </div>
      {open && children}
    </dialog>
  );
}

const RULES = {
  material: (v) => (/^[A-Z0-9_\-/.]{1,40}$/.test(v) ? '' : '1–40 letters, digits or - _ / .'),
  plant: (v) => (/^[A-Z0-9]{4}$/.test(v) ? '' : 'Enter a 4-character plant code'),
  description: (v) => (v.trim() && v.trim().length <= 60 ? '' : 'Required, up to 60 characters'),
  price: (v) => (/^\d+(\.\d{1,2})?$/.test(v) && Number(v) > 0 ? '' : 'A number above 0, up to 2 decimals'),
  currency: (v) => (/^[A-Z]{3}$/.test(v) ? '' : '3-letter code, e.g. INR'),
  validFrom: (v) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? '' : 'Pick a date'),
};

function EditForm({ mode, row, me, onCancel, onSaved, onConflict, handleError }) {
  const isCreate = mode === 'create';
  const allPlants = me.plants.includes('*');
  const [f, setF] = useState(
    isCreate
      ? { material: '', plant: allPlants ? '' : me.plants[0] || '', description: '', price: '', currency: 'INR', validFrom: today() }
      : { ...row, price: String(row.price) },
  );
  const [errors, setErrors] = useState({});
  const [serverError, setServerError] = useState('');
  const [saving, setSaving] = useState(false);

  const set = (k, upper) => (e) => {
    const v = upper ? e.target.value.toUpperCase() : e.target.value;
    setF((x) => ({ ...x, [k]: v }));
    setErrors((x) => ({ ...x, [k]: '' }));
  };

  const submit = async (e) => {
    e.preventDefault();
    const keys = isCreate ? Object.keys(RULES) : ['description', 'price', 'currency', 'validFrom'];
    const errs = Object.fromEntries(keys.map((k) => [k, RULES[k](String(f[k] ?? ''))]).filter(([, m]) => m));
    setErrors(errs);
    if (Object.keys(errs).length) return;

    const body = { description: f.description.trim(), price: Number(f.price), currency: f.currency, validFrom: f.validFrom };
    if (isCreate) Object.assign(body, { material: f.material.trim(), plant: f.plant });
    else for (const k of Object.keys(body)) if (body[k] === row[k]) delete body[k];
    if (!isCreate && !Object.keys(body).length) return onCancel();

    setSaving(true);
    setServerError('');
    try {
      if (isCreate) await api('/api/prices', { method: 'POST', body });
      else await api(`/api/prices/${row.id}`, { method: 'PATCH', body, etag: row.etag });
      onSaved(isCreate ? `${body.material} created in SAP` : `${row.material} saved in SAP`);
    } catch (err) {
      if (err.status === 412 || err.status === 404) return onConflict(err.message);
      setServerError(handleError(err));
      setSaving(false);
    }
  };

  const field = (k, label, input, hint) => (
    <label className={errors[k] ? 'invalid' : ''}>
      <span>{label}</span>
      {input}
      {errors[k] ? <small className="err">{errors[k]}</small> : hint ? <small className="muted">{hint}</small> : null}
    </label>
  );

  return (
    <form className="form" onSubmit={submit} noValidate>
      <div className="grid2">
        {field('material', 'Material', <input value={f.material} onChange={set('material', true)} disabled={!isCreate} maxLength={40} autoFocus={isCreate} />, isCreate ? '' : 'Cannot be changed')}
        {field(
          'plant',
          'Plant',
          isCreate && !allPlants ? (
            <select value={f.plant} onChange={set('plant')}>
              {me.plants.map((p) => <option key={p}>{p}</option>)}
            </select>
          ) : (
            <input value={f.plant} onChange={set('plant', true)} disabled={!isCreate} maxLength={4} />
          ),
          isCreate ? '' : 'Cannot be changed',
        )}
      </div>
      {field('description', 'Description', <input value={f.description} onChange={set('description')} maxLength={60} autoFocus={!isCreate} />)}
      <div className="grid3">
        {field('price', 'Price', <input value={f.price} onChange={set('price')} inputMode="decimal" />)}
        {field('currency', 'Currency', <input value={f.currency} onChange={set('currency', true)} maxLength={3} />)}
        {field('validFrom', 'Valid from', <input type="date" value={f.validFrom} onChange={set('validFrom')} />)}
      </div>
      {serverError && <p className="alert">{serverError}</p>}
      <div className="buttons">
        <button type="button" className="btn" onClick={onCancel} disabled={saving}>Cancel</button>
        <button type="submit" className="btn primary" disabled={saving}>{saving ? 'Saving to SAP…' : 'Save'}</button>
      </div>
    </form>
  );
}

function DeleteConfirm({ row, onCancel, onDone, handleError }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const go = async () => {
    setBusy(true);
    try {
      await api(`/api/prices/${row.id}`, { method: 'DELETE', etag: row.etag });
      onDone(`${row.material} / ${row.plant} deleted from SAP`);
    } catch (e) {
      if (e.status === 412 || e.status === 404) return onDone(e.message, 'warn');
      setError(handleError(e));
      setBusy(false);
    }
  };
  return (
    <div className="form">
      <p>
        Delete <strong>{row.material}</strong> for plant <strong>{row.plant}</strong> ({row.description}, {formatPrice(row.price)} {row.currency})?
        This removes it from SAP. The deletion is recorded in the change log.
      </p>
      {error && <p className="alert">{error}</p>}
      <div className="buttons">
        <button className="btn" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn danger solid" onClick={go} disabled={busy}>{busy ? 'Deleting…' : 'Delete'}</button>
      </div>
    </div>
  );
}

function History({ row, handleError }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api(`/api/prices/${row.id}/history`).then(setItems).catch((e) => setError(handleError(e)));
  }, [row.id, handleError]);
  if (error) return <p className="alert">{error}</p>;
  if (!items) return <p className="muted">Loading…</p>;
  if (!items.length) return <p className="muted">No changes recorded yet.</p>;
  return (
    <ol className="history">
      {items.map((h, i) => (
        <li key={i}>
          <div><strong>{h.action}</strong> by {h.user || 'unknown'}</div>
          <div className="muted small">{formatDateTime(h.at)}</div>
          {h.details && <div className="small">{h.details}</div>}
        </li>
      ))}
    </ol>
  );
}
