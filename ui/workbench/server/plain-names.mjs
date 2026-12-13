// Plain names for parameter codes (owner 13 Dec 2026: no raw codes like "growth.bus" on screen or in Ask answers).
// Display only: a fixed lookup, no numbers are computed. Used by the IRC checks page and by Ask (dsh-ask.mjs).
const CLASS = {bus: 'Bus', lcv: 'LCV', '2axle': '2-axle truck', '3axle': '3-axle truck', multi: 'Multi-axle truck', mav: 'Multi-axle truck',
  tractor: 'Tractor-trailer', car: 'Car', twowheeler: 'Two-wheeler'};
const cls = c => CLASS[String(c).toLowerCase()] ?? String(c).replace(/_/g, ' ');
const FIXED = {
  design_period: 'Design period (years)',
  ldf: 'Lane distribution factor (LDF)',
  'count location.msa': 'Location used for the MSA table',
  'count location.axle_load': 'Axle load survey location',
};
const cap = s => s.charAt(0).toUpperCase() + s.slice(1);

/** "pavement.growth.bus" -> "Bus growth rate"; "VDF.lcv" -> "LCV VDF"; "pavement.msa.2axle.2029" -> "2-axle truck MSA (2029)". */
export function plainParam(code) {
  const raw = String(code ?? '').trim();
  const c = raw.replace(/^pavement\./i, '');
  const low = c.toLowerCase();
  if (FIXED[low]) return FIXED[low];
  let m;
  if ((m = /^growth\.(\w+)$/i.exec(c))) return `${cls(m[1])} growth rate`;
  if ((m = /^vdf\.(\w+)$/i.exec(c))) return `${cls(m[1])} VDF`;
  if ((m = /^msa\.(\w+)\.(\d{4})$/i.exec(c))) return `${cls(m[1])} MSA (${m[2]})`;
  if ((m = /^msa\.(\w+)$/i.exec(c))) return `${cls(m[1])} MSA`;
  return cap(c.replace(/[._]+/g, ' ').trim()) || raw;
}

const CODE_IN_TEXT = /(?:\bpavement\.)?(?:\b(?:VDF|growth|msa)\.[A-Za-z0-9_]+(?:\.\d{4})?|\bCount location\.[A-Za-z_]+|\bdesign_period\b)/gi;
/** Replace every parameter code inside a sentence with its plain name (Ask answer lines). */
export function plainText(text) {
  return String(text ?? '').replace(CODE_IN_TEXT, m => plainParam(m));
}
