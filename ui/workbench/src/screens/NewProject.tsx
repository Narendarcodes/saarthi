import {useCallback, useEffect, useState} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Spinner} from '@astryxdesign/core/Spinner';
import '../review/engine.css';
import {completenessLine, docRow, DOC_TYPES, formErrors, type Completeness, type SetupDoc} from '../setup/setupModel';

/**
 * Spec 03: New project. Create the project, import its DPR PDFs from a folder on this machine, check what Saarthi
 * classified each one as, change any type (logged), and see whether the project is complete enough to run checks.
 */
const H = {'content-type': 'application/json', 'x-saarthi-client': 'workbench'};
const post = (b: object) => fetch('/api/dpr/setup', {method: 'POST', headers: H, body: JSON.stringify(b)}).then(r => r.json());

function projectFromHash(): string | null {
  const q = window.location.hash.split('?')[1] ?? '';
  return new URLSearchParams(q).get('id');
}

export function NewProject() {
  const [pid, setPid] = useState<string | null>(projectFromHash);
  const [form, setForm] = useState({name: '', nh: '', state: '', from_km: '', to_km: ''});
  const [folder, setFolder] = useState('');
  const [docs, setDocs] = useState<SetupDoc[]>([]);
  const [comp, setComp] = useState<Completeness | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string[]>([]);

  const load = useCallback((id: string) => fetch(`/api/dpr/setup/docs?project=${encodeURIComponent(id)}`).then(r => r.json())
    .then(j => { if (j?.ok) { setDocs(j.result.documents); setComp(j.result.completeness); } }).catch(() => {}), []);
  useEffect(() => {
    if (!pid) return;
    void load(pid);
    // Reopening a project: show what it was created with.
    fetch('/api/dpr/setup').then(r => r.json()).then(j => {
      const p = j?.ok ? j.result.projects.find((x: {id: string}) => x.id === pid) : null;
      if (p) setForm({name: p.name ?? '', nh: p.setup?.nh ?? '', state: p.setup?.state ?? '', from_km: p.setup?.from_km != null ? String(p.setup.from_km) : '', to_km: p.setup?.to_km != null ? String(p.setup.to_km) : ''});
    }).catch(() => {});
  }, [pid, load]);

  const create = async () => {
    const e = formErrors(form);
    setErr(e);
    if (e.length) return;
    setBusy('Creating project');
    const j = await post({action: 'create', ...form}).catch(() => null);
    setBusy(null);
    if (!j?.ok) return setErr([j?.error ?? 'Could not create the project']);
    setPid(j.result.id);
    window.location.hash = `#/new-project?id=${encodeURIComponent(j.result.id)}`;
  };
  const doImport = async () => {
    if (!pid || !folder.trim()) return setErr(['Enter the folder that holds the DPR PDFs']);
    setErr([]); setBusy('Importing and classifying');
    const j = await post({action: 'import', project: pid, folder: folder.trim()}).catch(() => null);
    setBusy(null);
    if (!j?.ok) return setErr([j?.error ?? 'Import failed']);
    const failed = (j.result.documents as SetupDoc[]).filter(d => d.error).map(d => `${d.file}: ${d.error}`);
    setErr(failed);
    void load(pid);
  };
  const setType = async (revision_id: string, doc_type: string) => {
    if (!pid) return;
    setBusy('Saving type');
    const j = await post({action: 'doc-type', project: pid, revision_id, doc_type}).catch(() => null);
    setBusy(null);
    if (!j?.ok) return setErr([j?.error ?? 'Could not save the type']);
    void load(pid);
  };

  const line = completenessLine(comp);
  const f = (k: keyof typeof form, label: string, hint?: string) => (
    <label className="hy-np__field">
      <span>{label}</span>
      <input value={form[k]} onChange={e => setForm({...form, [k]: e.target.value})} placeholder={hint} disabled={!!pid} />
    </label>
  );
  return (
    <section className="hy-eng hy-np" aria-labelledby="hy-np-h">
      <header>
        <h1 id="hy-np-h">New project</h1>
        <p className="hy-eng__sub">Create the project, import its DPR documents, and check what each one is. Checks run once every document is classified.</p>
      </header>
      <section className="hy-eng__card" aria-labelledby="hy-np-1">
        <h2 id="hy-np-1">1. Project</h2>
        <div className="hy-np__grid">
          {f('name', 'Project name', 'e.g. 4-laning of NH-753B, Sagbara to Netrang')}
          {f('nh', 'NH number', 'NH-753B')}
          {f('state', 'State', 'Gujarat')}
          {f('from_km', 'Design chainage from (km)', 'optional')}
          {f('to_km', 'Design chainage to (km)', 'optional')}
        </div>
        {pid ? <p className="hy-eng__muted">Project <strong>{pid}</strong> created.</p>
          : <button type="button" className="hy-hw__btn hy-hw__btn--primary" onClick={create} disabled={!!busy}>Create project</button>}
      </section>
      {pid ? (
        <section className="hy-eng__card" aria-labelledby="hy-np-2">
          <h2 id="hy-np-2">2. Import documents</h2>
          <div className="hy-np__row">
            <label className="hy-np__field hy-np__field--grow">
              <span>Folder with the DPR PDFs (on this machine)</span>
              <input value={folder} onChange={e => setFolder(e.target.value)} placeholder="/data/home/saarthi/src/inputs/NH-753B" />
            </label>
            <button type="button" className="hy-hw__btn hy-hw__btn--primary" onClick={doImport} disabled={!!busy}>Import and classify</button>
          </div>
        </section>
      ) : null}
      {busy ? <Spinner label={busy} /> : null}
      {err.length ? <div role="alert" className="hy-np__err">{err.map(e => <p key={e}>{e}</p>)}</div> : null}
      {pid ? (
        <section className="hy-eng__card" aria-labelledby="hy-np-3">
          <div className="hy-np__row">
            <h2 id="hy-np-3">3. Documents</h2>
            <Badge label={line.label} variant={line.label === 'Complete' ? 'success' : 'warning'} />
          </div>
          <p className="hy-eng__sub">{line.text}</p>
          {docs.length ? (
            <table className="hy-stack hy-np__table">
              <thead><tr><th>File</th><th>Pages</th><th>Type</th><th>Confidence</th><th>Basis</th></tr></thead>
              <tbody>
                {docs.map(docRow).map(r => (
                  <tr key={r.id} data-check={r.needsCheck || undefined}>
                    <td><a href={`/api/dpr/doc/${r.id}`} target="_blank" rel="noreferrer">{r.file}</a><br /><span className="hy-eng__muted">{r.who}</span></td>
                    <td>{r.pages === '—' ? '—' : `${r.pages} page${r.pages === '1' ? '' : 's'}`}</td>
                    <td>
                      <select aria-label={`Type of ${r.file}`} value={r.type} onChange={e => setType(r.id, e.target.value)} disabled={!!busy}>
                        {DOC_TYPES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                      </select>
                      {r.needsCheck ? <button type="button" className="hy-hw__btn" onClick={() => setType(r.id, r.type)} disabled={!!busy}>Confirm</button> : null}
                    </td>
                    <td>{r.confidence === '—' ? '—' : `${r.confidence} sure`}</td>
                    <td>{r.basis}{r.quote ? <><br /><span className="hy-np__quote">“{r.quote}”{r.page ? ` · p. ${r.page}` : ''}</span></> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <p className="hy-eng__muted">No documents imported yet.</p>}
        </section>
      ) : null}
    </section>
  );
}
