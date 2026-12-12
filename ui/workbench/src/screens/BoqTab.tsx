import {useCallback, useEffect, useMemo, useState} from 'react';
import {Spinner} from '@astryxdesign/core/Spinner';
import {StatusMark} from '../review/StatusMark';
import {CellViewer} from '../evidence/EvidenceViewer';
import {evalHref, type EvalQuery} from '../routes';
import {
  BOQ_SECTIONS, SECTION_LABEL, boqTiles, chainage, engineProof, filterItems, groupDigits, isSection, itemSheets, lengthBands, loadBoq,
  parseRef, pct, recapFlags, recapRows, refLabel, rerunBoq, sectionChecks, stripExtent, type BoqCheck, type BoqData, type BoqSection,
} from '../review/boq';
import '../review/boq.css';

/**
 * Spec 14 G4: the Evaluation Centre BOQ tab. Reads GET /api/dpr/boq (tool output only; the page never computes a
 * number) and re-runs the checks with POST /api/dpr/boq-run. Deep link: ?section=items&sheet=Abs-Drain (AC14.21).
 */
export function BoqTab({projectId, query}: {projectId: string; query: EvalQuery}) {
  const [data, setData] = useState<BoqData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const d = await loadBoq();
    if ('error' in d) { setError(d.error); setData(null); } else { setError(null); setData(d); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const rerun = async () => {
    setRunning(true); setRunError(null);
    const r = await rerunBoq();
    if (!r.ok) setRunError(r.error ?? 'Re-run failed');
    await load();
    setRunning(false);
  };
  const section: BoqSection = isSection(query.section) ? query.section : 'lengths';

  if (!data && !error) return <Spinner label="Loading BOQ checks" />;
  if (error || !data) return <p className="hy-w1__muted">BOQ checks unavailable: {error}</p>;
  const f = data.findings;
  if (!f.workbook) {
    return (
      <section className="hy-boq hy-boq__empty" aria-label="BOQ">
        <p>No cost workbook yet.</p>
        <RunButton running={running} onRun={rerun} label="Check cost workbook" />
        {runError ? <p role="alert" className="hy-boq__err">{runError}</p> : null}
      </section>
    );
  }
  const proof = engineProof(f.engine2);
  const tiles = boqTiles(f);
  return (
    <section className="hy-boq" aria-label="BOQ cost check">
      <header className="hy-boq__head">
        <div className="hy-boq__wb">
          <h3 title={f.workbook.path}>{f.workbook.path}</h3>
          <p className="hy-boq__meta">
            <span>{f.workbook.sheets} sheets</span>
            <span className="hy-mono" title={f.workbook.sha256}>sha {f.workbook.sha256.slice(0, 12)}</span>
            {f.run_at ? <span>Checked {f.run_at}</span> : null}
          </p>
          <p className="hy-boq__proof" data-ok={proof.ok === null ? 'none' : String(proof.ok)}>
            <span aria-hidden="true">{proof.ok ? '✓' : proof.ok === false ? '✕' : '–'}</span>
            Two engines: Python Decimal and {proof.text}
          </p>
        </div>
        <RunButton running={running} onRun={rerun} label="Re-run checks" />
      </header>
      {runError ? <p role="alert" className="hy-boq__err">Re-run failed: {runError}</p> : null}

      <ul className="hy-boq__tiles">
        {tiles.map(t => (
          <li key={t.id}>
            <a href={evalHref(projectId, 'boq', {section: t.section})} data-state={t.state}>
              <span className="hy-boq__tlabel">{t.label}</span>
              <span className="hy-boq__tvalue hy-mono">{breakAtPoint(t.value)}</span>
              <span className="hy-boq__tstate"><StatusMark state={t.state} /></span>
            </a>
          </li>
        ))}
      </ul>

      <nav className="hy-area__filters hy-ec__filters hy-boq__sections" aria-label="BOQ sections">
        {BOQ_SECTIONS.map(s => (
          <a key={s} href={evalHref(projectId, 'boq', {section: s})} aria-current={section === s ? 'page' : undefined} data-active={section === s || undefined}>
            {SECTION_LABEL[s]}
          </a>
        ))}
      </nav>

      <CheckList checks={sectionChecks(f.checks, section)} />
      {section === 'lengths' ? <Lengths data={data} /> : section === 'items' ? <Items data={data} projectId={projectId} sheet={query.sheet} /> : <Recap data={data} />}
    </section>
  );
}

/** Lets a long amount wrap only at its decimal point (the digits stay as the tool gave them). */
function breakAtPoint(v: string) {
  const i = v.indexOf('.');
  return i < 0 ? v : <>{v.slice(0, i)}<wbr />{v.slice(i)}</>;
}

function RunButton({running, onRun, label}: {running: boolean; onRun: () => void; label: string}) {
  return (
    <button type="button" className="hy-w1-btn hy-boq__run" onClick={onRun} disabled={running} aria-busy={running}>
      {running ? 'Running both engines…' : label}
    </button>
  );
}

/** A cited `Sheet!Cell`: opens the office-kit picture of its range with the cell outlined (AC14.17, AC14.20). */
export function CellChip({cellRef}: {cellRef: string}) {
  const [open, setOpen] = useState(false);
  if (!parseRef(cellRef)) return <span className="hy-chip hy-boq__cell hy-mono" title={cellRef}>{refLabel(cellRef)}</span>;
  return (
    <>
      <button type="button" className="hy-chip hy-boq__cell hy-mono" title={`${cellRef}: open the cell in the workbook`} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {refLabel(cellRef)}
      </button>
      {open ? <CellViewer cellRef={cellRef} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function CheckList({checks}: {checks: BoqCheck[]}) {
  return (
    <ol className="hy-boq__checks">
      {checks.map(c => (
        <li key={c.check} data-state={c.state}>
          <div className="hy-boq__chead">
            <StatusMark state={c.state} />
            <span className="hy-mono hy-boq__cid">{c.check}</span>
            <span className="hy-boq__cmsg">{c.message}</span>
            {c.severity ? <span className="hy-boq__sev" data-sev={c.severity}>{c.severity}</span> : null}
          </div>
          <p className="hy-boq__formula"><span>Formula</span> <code>{c.formula}</code></p>
          <p className="hy-boq__inputs">
            {c.inputs.slice(0, 8).map((i, k) => (
              <span key={k} className="hy-boq__input">
                {i.ref.includes('!') ? <CellChip cellRef={i.ref} /> : <span className="hy-boq__iref">{i.ref}</span>}
                <span className="hy-mono">{typeof i.value === 'number' ? i.value : groupDigits(i.value)}</span>
              </span>
            ))}
            {c.inputs.length > 8 ? <span className="hy-w1__muted">+{c.inputs.length - 8} more</span> : null}
          </p>
        </li>
      ))}
    </ol>
  );
}

function Lengths({data}: {data: BoqData}) {
  const ext = stripExtent(data.findings.checks);
  const bands = lengthBands(data.findings.checks);
  const rows = data.items.tcs;
  return (
    <div className="hy-boq__sec">
      {ext ? (
        <figure className="hy-boq__strip" aria-label={`Workbook TCS coverage ${chainage(ext[0])} to ${chainage(ext[1])}`}>
          <div className="hy-boq__bar">
            {rows.map(r => <i key={r.row} className="hy-boq__cov" style={{left: `${pct(r.from_m, ext)}%`, width: `${pct(r.to_m, ext) - pct(r.from_m, ext)}%`}} />)}
            {bands.map((b, k) => <b key={k} className="hy-boq__gap" title={`Missing ${chainage(b.from_m)}–${chainage(b.to_m)} (${groupDigits(b.length_m)} m)`}
              style={{left: `${pct(b.from_m, ext)}%`, width: `${pct(b.to_m, ext) - pct(b.from_m, ext)}%`}} />)}
          </div>
          <figcaption>
            <span className="hy-mono">{chainage(ext[0])}</span>
            <span className="hy-boq__legend"><i className="hy-boq__cov" /> in workbook <b className="hy-boq__gap" /> missing</span>
            <span className="hy-mono">{chainage(ext[1])}</span>
          </figcaption>
          {bands.length ? (
            <ul className="hy-boq__gaps">
              {bands.map((b, k) => <li key={k}>Missing <span className="hy-mono">{chainage(b.from_m)} → {chainage(b.to_m)}</span> · <span className="hy-mono">{groupDigits(b.length_m)} m</span></li>)}
            </ul>
          ) : null}
        </figure>
      ) : null}
      <div className="hy-boq__scroll">
        <table className="hy-boq__table">
          <caption>TCS Schedule in the workbook ({rows.length} rows)</caption>
          <thead><tr><th>From</th><th>To</th><th className="hy-boq__num">Length (m)</th><th>TCS</th><th>Cell</th></tr></thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.row}>
                <td className="hy-mono">{chainage(r.from_m)}</td><td className="hy-mono">{chainage(r.to_m)}</td>
                <td className="hy-boq__num hy-mono">{groupDigits(r.length)}</td><td>{r.tcs_id}</td><td><CellChip cellRef={r.ref} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Items({data, projectId, sheet}: {data: BoqData; projectId: string; sheet?: string}) {
  const sheets = useMemo(() => itemSheets(data.items, data.findings.workbook?.abs_sheets ?? []), [data]);
  const shown = filterItems(data.items.items, sheet).filter(i => i.kind === 'item');
  return (
    <div className="hy-boq__sec">
      <div className="hy-area__filters hy-ec__filters hy-boq__sheets" role="group" aria-label="Filter by sheet">
        <a href={evalHref(projectId, 'boq', {section: 'items'})} data-active={!sheet || undefined}>All sheets</a>
        {sheets.map(s => (
          <a key={s.sheet} href={evalHref(projectId, 'boq', {section: 'items', sheet: s.sheet})} data-active={sheet === s.sheet || undefined}>
            {s.sheet} <span className="hy-mono">{s.n}</span>{s.failed ? <i className="hy-boq__nfail">{s.failed}</i> : null}
          </a>
        ))}
      </div>
      <div className="hy-boq__scroll">
        <table className="hy-boq__table hy-boq__items">
          <caption>{shown.length} priced item{shown.length === 1 ? '' : 's'}{sheet ? ` in ${sheet}` : ''}</caption>
          <thead><tr><th>Item</th><th>Unit</th><th className="hy-boq__num">Qty</th><th className="hy-boq__num">Rate</th><th className="hy-boq__num">Amount</th><th className="hy-boq__num">Qty × Rate</th><th>Status</th><th>Cell</th></tr></thead>
          <tbody>
            {shown.map(i => (
              <tr key={`${i.sheet}-${i.row}`} data-state={i.state}>
                <td className="hy-boq__desc" title={i.description}><span className="hy-boq__clamp">{i.sr ? <span className="hy-mono">{i.sr}. </span> : null}{i.description}</span></td>
                <td>{i.unit}</td>
                <td className="hy-boq__num hy-mono">{groupDigits(i.qty)}</td>
                <td className="hy-boq__num hy-mono">{groupDigits(i.rate)}</td>
                <td className="hy-boq__num hy-mono">{i.ref_error ? '#REF!' : groupDigits(i.amount)}</td>
                <td className="hy-boq__num hy-mono">{groupDigits(i.recomputed)}</td>
                <td><StatusMark state={i.state} /></td>
                <td><CellChip cellRef={i.amount_ref} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Recap({data}: {data: BoqData}) {
  const rows = recapRows(data.items.recap);
  const flags = recapFlags(data.findings.checks);
  return (
    <div className="hy-boq__sec">
      <div className="hy-boq__scroll">
        <table className="hy-boq__table hy-boq__recap">
          <caption>{data.items.recap?.sheet ?? 'RECAP'} ({rows.length} lines)</caption>
          <thead><tr><th>Line</th><th className="hy-boq__num">Amount (₹)</th><th className="hy-boq__num">Previous (₹)</th><th>Cell</th><th>Flags</th></tr></thead>
          <tbody>
            {rows.map(l => {
              const fl = [...(flags.get(l.ref) ?? []), ...(flags.get(l.diff_ref) ?? [])];
              return (
                <tr key={l.row} data-flag={fl.length ? 'true' : undefined}>
                  <td className="hy-boq__desc" title={`${l.label}\n${l.formula}`}><span className="hy-boq__clamp">{l.label}</span></td>
                  <td className="hy-boq__num hy-mono">{groupDigits(l.value)}</td>
                  <td className="hy-boq__num hy-mono">{groupDigits(l.old)}</td>
                  <td><CellChip cellRef={l.ref} /></td>
                  <td>{fl.map(x => <span key={x} className="hy-boq__flag">{x}</span>)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
