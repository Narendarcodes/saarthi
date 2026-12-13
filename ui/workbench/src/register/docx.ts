/**
 * Minimal DOCX writer (zero dependencies): paragraphs with a few run styles, in a stored ZIP (reuses xlsx.zipStore).
 * Enough for the W6 observation letter; opens in Word, LibreOffice and Google Docs. Pure, Node-testable.
 */
import {zipStore} from './xlsx.ts';

const enc = new TextEncoder();
const esc = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export type DocxPara = {text: string; style: 'title' | 'heading' | 'subheading' | 'body' | 'item' | 'kv' | 'ref' | 'note'; /** Bold run before the text, e.g. "Basis: ". */ label?: string};

const RUN: Record<DocxPara['style'], {pPr: string; rPr: string}> = {
  title: {pPr: '<w:spacing w:before="120" w:after="120"/>', rPr: '<w:b/><w:sz w:val="24"/>'},
  heading: {pPr: '<w:spacing w:before="240" w:after="80"/>', rPr: '<w:b/><w:sz w:val="22"/>'},
  subheading: {pPr: '<w:spacing w:before="200" w:after="60"/>', rPr: '<w:b/><w:i/><w:sz w:val="21"/>'},
  body: {pPr: '<w:spacing w:after="120"/>', rPr: '<w:sz w:val="22"/>'},
  kv: {pPr: '<w:spacing w:after="40"/><w:ind w:left="360"/>', rPr: '<w:sz w:val="20"/>'},
  item: {pPr: '<w:spacing w:before="80" w:after="40"/><w:ind w:left="360" w:hanging="360"/>', rPr: '<w:sz w:val="22"/>'},
  ref: {pPr: '<w:spacing w:after="80"/><w:ind w:left="360"/>', rPr: '<w:color w:val="4A463F"/><w:sz w:val="20"/>'},
  note: {pPr: '<w:spacing w:after="120"/>', rPr: '<w:i/><w:color w:val="4A463F"/><w:sz w:val="20"/>'},
};

export function docxBytes(paras: DocxPara[]): Uint8Array {
  const x = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const run = (rPr: string, text: string) => `<w:r><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>${rPr}</w:rPr><w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
  const body = paras.map(p => `<w:p><w:pPr>${RUN[p.style].pPr}</w:pPr>${p.label ? run('<w:b/>' + RUN[p.style].rPr.replace('<w:b/>', ''), p.label) : ''}${run(RUN[p.style].rPr, p.text)}</w:p>`).join('');
  const files: [string, string][] = [
    ['[Content_Types].xml', `${x}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`],
    ['_rels/.rels', `${x}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`],
    ['word/document.xml', `${x}<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>`],
  ];
  return zipStore(files.map(([name, s]) => ({name, data: enc.encode(s)})));
}

export const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
