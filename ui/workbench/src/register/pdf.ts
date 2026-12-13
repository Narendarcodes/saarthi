/**
 * Spec 02 AC2.9: minimal PDF writer (zero dependencies) for the observation letter. A4 portrait, the PDF base-14
 * Helvetica fonts (no embedding), WinAnsi text, word wrap from the Helvetica metrics, page numbers in the footer.
 * Takes the same paragraphs as the DOCX writer, so Word and PDF say the same thing. Pure, Node-testable.
 */
import type {DocxPara} from './docx.ts';

const W = 595.28, H = 841.89, M = 72;
type Font = 'F1' | 'F2' | 'F3';   // Helvetica, Helvetica-Bold, Helvetica-Oblique

// Advance widths (1/1000 em) for ASCII 32..126.
const HELV = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667,
  944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500,
  278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556,
  333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667,
  944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556,
  333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];

const WIN: Record<string, number> = {'€': 0x80, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97, '™': 0x99};
const SUBST: Record<string, string> = {'→': '->', '←': '<-', '≤': '<=', '≥': '>=', '₹': 'Rs. ', '‹': '<', '›': '>', '≈': '~', '\u00a0': ' '};

/** Unicode -> WinAnsi byte codes; characters WinAnsi lacks are spelled out (→ "->") or become "?". */
export function winAnsi(text: string): number[] {
  const out: number[] = [];
  for (const ch of text.replace(/[\r\n\t]+/g, ' ')) {
    const s = SUBST[ch];
    if (s) { for (const c of s) out.push(c.charCodeAt(0)); continue; }
    const c = ch.codePointAt(0)!;
    if (c >= 32 && c <= 126) out.push(c);
    else if (WIN[ch]) out.push(WIN[ch]);
    else if (c >= 0xa0 && c <= 0xff) out.push(c);
    else if (c >= 32) out.push(63);
  }
  return out;
}

const width = (codes: number[], font: Font, size: number) =>
  codes.reduce((w, c) => w + ((c >= 32 && c <= 126 ? (font === 'F2' ? BOLD : HELV)[c - 32] : 556) / 1000) * size, 0);

/** Greedy word wrap to maxWidth points; a word longer than a line is broken. */
export function wrap(text: string, font: Font, size: number, maxWidth: number, firstWidth = maxWidth): number[][] {
  const words = text.split(/ +/).filter(Boolean).map(winAnsi);
  const lines: number[][] = [];
  let cur: number[] = [];
  const sp = [32];
  const lim = () => (lines.length ? maxWidth : firstWidth);
  for (let w of words) {
    while (width(w, font, size) > lim()) {   // hard-break a very long token
      let n = w.length;
      while (n > 1 && width(w.slice(0, n), font, size) > lim()) n--;
      if (cur.length) { lines.push(cur); cur = []; }
      lines.push(w.slice(0, n)); w = w.slice(n);
    }
    const next = cur.length ? [...cur, ...sp, ...w] : w;
    if (width(next, font, size) <= lim()) cur = next; else { if (cur.length || lines.length) lines.push(cur); else lines.push([]); cur = w; }
  }
  if (cur.length || !lines.length) lines.push(cur);
  return lines;
}

const STYLE: Record<DocxPara['style'], {font: Font; size: number; before: number; after: number; indent: number; grey: boolean}> = {
  title: {font: 'F2', size: 12, before: 6, after: 6, indent: 0, grey: false},
  heading: {font: 'F2', size: 11, before: 12, after: 4, indent: 0, grey: false},
  subheading: {font: 'F2', size: 10.5, before: 8, after: 3, indent: 0, grey: true},
  body: {font: 'F1', size: 11, before: 0, after: 6, indent: 0, grey: false},
  kv: {font: 'F1', size: 10, before: 0, after: 2, indent: 18, grey: false},
  item: {font: 'F1', size: 11, before: 4, after: 2, indent: 18, grey: false},
  ref: {font: 'F1', size: 10, before: 0, after: 4, indent: 18, grey: true},
  note: {font: 'F3', size: 10, before: 0, after: 6, indent: 0, grey: true},
};

const str = (codes: number[]) => '(' + codes.map(c => (c === 40 || c === 41 || c === 92 ? '\\' + String.fromCharCode(c)
  : c > 126 ? '\\' + c.toString(8).padStart(3, '0') : String.fromCharCode(c))).join('') + ')';

type Line = {x: number; y: number; font: Font; size: number; grey: boolean; codes: number[]; label?: number[]};

export function layout(paras: DocxPara[]): Line[][] {
  const pages: Line[][] = [[]];
  let y = H - M;
  for (const p of paras) {
    const st = STYLE[p.style];
    const lh = st.size * 1.35;
    const first = p.style === 'item' ? M : M + st.indent;   // hanging indent for numbered items
    const label = p.label ? winAnsi(p.label) : undefined;
    const lw = label ? width(label, 'F2', st.size) : 0;
    const lines = wrap(p.text, st.font, st.size, W - 2 * M - st.indent, W - 2 * M - st.indent - lw);
    y -= st.before;
    if (p.style === 'heading' && y - lh * 3 < M + 18) { pages.push([]); y = H - M; }   // keep a heading with its first lines
    lines.forEach((codes, i) => {
      if (y - lh < M + 18) { pages.push([]); y = H - M; }
      y -= lh;
      pages[pages.length - 1].push({x: i === 0 ? first : M + st.indent, y, font: st.font, size: st.size, grey: st.grey, codes, ...(i === 0 && label ? {label} : {})});
    });
    y -= st.after;
  }
  return pages;
}

export function pdfBytes(paras: DocxPara[], title = 'Observation letter'): Uint8Array {
  const pages = layout(paras);
  const objs: string[] = [];          // objs[i] is object i+1
  const add = (s: string) => { objs.push(s); return objs.length; };
  const catalog = add(''), pagesObj = add('');
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  const f3 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique /Encoding /WinAnsiEncoding >>');
  const kids: number[] = [];
  pages.forEach((lines, i) => {
    const body = lines.map(l => `BT ${l.grey ? '0.29 0.27 0.25' : '0 0 0'} rg ${l.label ? `/F2 ${l.size} Tf ${l.x.toFixed(2)} ${l.y.toFixed(2)} Td ${str(l.label)} Tj /${l.font} ${l.size} Tf ${str(l.codes)} Tj` : `/${l.font} ${l.size} Tf ${l.x.toFixed(2)} ${l.y.toFixed(2)} Td ${str(l.codes)} Tj`} ET`);
    const foot = winAnsi(`${title} · page ${i + 1} of ${pages.length}`);
    body.push(`BT 0.36 0.35 0.31 rg /F1 8 Tf ${M} ${(M / 2).toFixed(2)} Td ${str(foot)} Tj ET`);
    const content = body.join('\n');
    const c = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R /F3 ${f3} 0 R >> >> /Contents ${c} 0 R >>`));
  });
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  const info = add(`<< /Title ${str(winAnsi(title))} /Producer (Saarthi workbench) >>`);
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => { offsets.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  // Every char is < 256 (the binary comment uses latin-1 bytes), so one char = one byte.
  return Uint8Array.from(out, c => c.charCodeAt(0));
}

export const PDF_MIME = 'application/pdf';
