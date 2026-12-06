#!/usr/bin/env python3
"""Corridor data from a DPR Schedule B (NHAI EPC/HAM format) -> public/data/corridor.json (git-ignored).

Deterministic, text-layer only (pdfplumber). No model. Every segment/point/check carries the
physical page it was read from, so the Corridor screen can show an evidence chip for it.
Usage: python3 scripts/extract_corridor.py "<Schedule B.pdf>" public/data/corridor.json [--project NH753B] [--doc-id <revision id>]
--doc-id: the sidecar revision id of this PDF once it is registered (register ... --ingest); with it, Corridor
chips open the evidence viewer through the dev bridge (GET /api/dpr/doc/<id>). Without it chips show doc + page only.
Checks emitted here (TCS-C1..C4) are the PROPOSED TCS-schedule continuity checks, not approved rules.
"""
import hashlib, json, re, sys
import pdfplumber

KM = r'(\d{1,3}\+\d{3})'
def km(s): a, b = s.split('+'); return round(int(a) + int(b) / 1000, 3)
def fkm(x): w = int(x + 1e-9); return f"{w}+{round((x - w) * 1000):03d}"

def main(pdf, out, project='NH753B', doc_id=None):
    doc = pdf.replace('\\', '/').split('/')[-1]
    sha = hashlib.sha256(open(pdf, 'rb').read()).hexdigest()
    tcs, pav, structs, junc = [], [], [], []
    start = end = None
    with pdfplumber.open(pdf) as p:
        ctx = ''
        for i, page in enumerate(p.pages):
            pg = i + 1
            text = page.extract_text() or ''
            if start is None:
                m = re.search(r'Design Chainage\s+' + KM + r'\s+to\s+' + KM, text.replace('\n', ' '))
                if m: start, end = km(m.group(1)), km(m.group(2))
            for line in text.split('\n'):
                line = line.strip()
                h = re.match(r'^(\d\.\d+(?:\.\d+)?)\s+(.+)$', line)
                if h and not re.match(r'^\d\.\d+\s+\d', line): ctx = h.group(2)
                m = re.match(r'^(\d+)\s+' + KM + r'\s+' + KM + r'\s+(\d+)\s+(TCS-\w+)\b\s*(.*)$', line)
                if m:
                    tcs.append({'sr': int(m.group(1)), 'from': km(m.group(2)), 'to': km(m.group(3)), 'len_m': int(m.group(4)), 'label': m.group(5), 'page': pg}); continue
                m = re.match(r'^(\d+)\s+' + KM + r'\s+' + KM + r'\s+(Flexible|Rigid)\b\s*(.*)$', line)
                if m:
                    pav.append({'from': km(m.group(2)), 'to': km(m.group(3)), 'label': m.group(4) + (f" ({m.group(5).strip()})" if m.group(5).strip() else ''), 'page': pg}); continue
                m = re.match(r'^(\d+)\s+' + KM + r'\s+([TXY])\s+(.*)$', line)
                if m and ('Junction' in ctx or 'Intersection' in ctx):
                    junc.append({'km': km(m.group(2)), 'label': f"{m.group(3)}-junction · {('Major' if 'Major' in ctx else 'Minor')}", 'page': pg}); continue
                m = re.match(r'^(\d+)\s+(?:(Major Bridge|Minor Bridge)\s+)?' + KM + r'\b(.*)$', line)
                if m and (m.group(2) or not re.search(r'(?i)junction|intersection|footpath|toll|\brow\b|utility|drain|bus|truck|service road|TCS|railing|retained|marine', ctx)):
                    rest = m.group(4)
                    kind = m.group(2) or next((k for k in ('Pipe Culvert', 'Box Culvert', 'Slab Culvert') if k in rest), None)
                    if not kind:
                        ab = re.search(r'\((VUP|LVUP|SVUP|PUP|VOP|ROB|RUB|IC)\)', ctx) or re.search(r'(Flyover|Viaduct|FOB)', ctx)
                        kind = ab.group(1) if ab else ('Box culvert' if re.search(r'(?i)box culvert', ctx) else 'Culvert' if re.search(r'(?i)culvert', ctx)
                                                        else 'New bridge' if re.search(r'(?i)new bridges', ctx) else 'Bridge' if re.search(r'(?i)bridges? to be', ctx) else None)
                    if kind: structs.append({'km': km(m.group(3)), 'label': kind, 'page': pg})
    tcs.sort(key=lambda r: r['from'])
    # Junctions: Schedule B lists some junctions twice (summary table in 3.1 and again in 3.2); keep one per chainage + type.
    jseen = set(); junc = [j for j in sorted(junc, key=lambda j: (j['km'], j['page'])) if not ((j['km'], j['label'][0]) in jseen or jseen.add((j['km'], j['label'][0])))]
    seen = set(); structs = [s for s in sorted(structs, key=lambda s: s['km']) if not ((s['km'], s['label']) in seen or seen.add((s['km'], s['label'])))]
    checks = []
    def chk(cid, sev, title, msg, a, b, pages):
        checks.append({'id': cid, 'state': ('REVIEW' if cid == 'TCS-C6' else 'FAIL') if sev != 'info' else 'PASS', 'severity': sev, 'title': title, 'message': msg,
                       'km_from': a, 'km_to': b, 'sources': [{'doc': doc, 'page': x} for x in sorted(set(pages))]})
    if tcs and start is not None:
        if abs(tcs[0]['from'] - start) > 0.0005:
            chk('TCS-C1', 'warning', 'TCS schedule does not start at the project start', f"First TCS row starts at {fkm(tcs[0]['from'])}; project starts at {fkm(start)}.", start, tcs[0]['from'], [tcs[0]['page'], 2])
        if abs(tcs[-1]['to'] - end) > 0.0005:
            chk('TCS-C1', 'warning', 'TCS schedule does not reach the project end', f"Last TCS row ends at {fkm(tcs[-1]['to'])}; project ends at {fkm(end)}.", tcs[-1]['to'], end, [tcs[-1]['page'], 2])
        for a, b in zip(tcs, tcs[1:]):
            gap = round(b['from'] - a['to'], 3)
            if gap > 0.0005: chk('TCS-C2', 'warning', 'Gap in the TCS schedule', f"No TCS between {fkm(a['to'])} (row {a['sr']}) and {fkm(b['from'])} (row {b['sr']}): {round(gap*1000)} m.", a['to'], b['from'], [a['page'], b['page']])
            elif gap < -0.0005: chk('TCS-C2', 'warning', 'Overlap in the TCS schedule', f"Rows {a['sr']} and {b['sr']} overlap by {round(-gap*1000)} m at {fkm(b['from'])}.", b['from'], a['to'], [a['page'], b['page']])
        for r in tcs:
            calc = round((r['to'] - r['from']) * 1000)
            if abs(calc - r['len_m']) > 1: chk('TCS-C3', 'warning', 'TCS row length does not match its chainages', f"Row {r['sr']} {r['label']}: stated {r['len_m']} m, chainages give {calc} m.", r['from'], r['to'], [r['page']])
        srs = sorted(r['sr'] for r in tcs); missing = sorted(set(range(1, max(srs) + 1)) - set(srs))
        if missing: chk('TCS-C4', 'info', 'TCS rows not read from the text layer', f"Rows {missing[:12]}{'…' if len(missing) > 12 else ''} were not parsed; check the PDF before relying on gaps near them.", start, start, [tcs[0]['page']])
        for pv in pav:
            want = re.search(r'TCS-\w+', pv['label'])
            if not want: continue
            over = [r for r in tcs if r['from'] < pv['to'] - 0.0005 and r['to'] > pv['from'] + 0.0005]
            bad = [r for r in over if r['label'] != want.group(0)]
            if bad: chk('TCS-C6', 'warning', 'Rigid pavement stretch and TCS disagree', f"Pavement table gives {want.group(0)} for {fkm(pv['from'])}-{fkm(pv['to'])}; TCS schedule has {', '.join(sorted(set(r['label'] for r in bad)))} there.", pv['from'], pv['to'], [pv['page']] + [r['page'] for r in bad])
            else: chk('TCS-C6', 'info', 'Rigid pavement stretch matches the TCS schedule', f"{want.group(0)} from {fkm(pv['from'])} to {fkm(pv['to'])} in both the pavement table and the TCS schedule.", pv['from'], pv['to'], [pv['page']] + [r['page'] for r in over])
        total = sum(r['len_m'] for r in tcs)
        chk('TCS-C5', 'info', 'TCS lengths vs project length', f"{len(tcs)} TCS rows total {total/1000:.3f} km; project length {end-start:.3f} km ({fkm(start)} to {fkm(end)}).", start, end, [2] + [tcs[0]['page']])
    data = {'schema': 'hyperion.corridor.v1', 'project': project, 'doc': doc, 'doc_sha256': sha, **({'doc_id': doc_id} if doc_id else {}), 'start_km': start, 'end_km': end,
            'tracks': [
                {'id': 'tcs', 'label': 'Typical cross-sections (TCS)', 'doc': doc, 'segments': [{k: r[k] for k in ('from', 'to', 'label', 'page')} for r in tcs]},
                {'id': 'pavement', 'label': 'Pavement reconstruction', 'doc': doc, 'segments': pav},
            ],
            'points': [{'track': 'structures', **s} for s in structs] + [{'track': 'junctions', **j} for j in junc],
            'checks': checks,
            'counts': {'tcs_rows': len(tcs), 'pavement_rows': len(pav), 'structures': len(structs), 'junctions': len(junc)}}
    open(out, 'w').write(json.dumps(data, indent=1))
    print(json.dumps(data['counts']), 'checks', len(checks), 'extent', start, end)

if __name__ == '__main__':
    a = sys.argv[1:]; proj = a[a.index('--project') + 1] if '--project' in a else 'NH753B'
    did = a[a.index('--doc-id') + 1] if '--doc-id' in a else None
    main(a[0], a[1], proj, did)
