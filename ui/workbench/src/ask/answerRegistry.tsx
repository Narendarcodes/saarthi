import {PART_KINDS, PART_LABEL} from './partLabels';
import type {ReactNode} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Blockquote} from '@astryxdesign/core/Blockquote';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import {EvidenceChip, EvidenceChips, UnverifiedChip, isSourced, useDocRefs, type EvidenceSource} from '../evidence/EvidenceChip';
import {resolveDocId} from '../evidence/resolve.ts';
import {numberSources, severityTone, tagHref, type Cite} from './gemini.ts';
import {sourcePill, briefDoc} from './sourcesSheet.ts';
import {PdfIcon} from './pdfIcon';
import {OpenSource} from './openSource';
import {SEVERITY_VARIANT} from '../evidence/severity';
import {shapeAnswer, type Tag} from './sections.ts';
import type {FindingSeverity} from '../evidence/severity';

/**
 * Ask Saarthi answer registry (UI-PLAN owner requirement 1, build-order step 7).
 * An answer is a list of parts; each part must be one of the REGISTERED components below.
 * Guardrails, enforced here rather than by the model:
 *  - an unknown part kind is never rendered as free text; it shows an UNVERIFIED block;
 *  - a part with no sources renders inside an UNVERIFIED block and is not countable/exportable.
 */
type Sourced = {sources?: EvidenceSource[]};
export type AnswerPart =
  | ({kind: 'FindingList'; items: {id: string; severity: FindingSeverity; text: string}[]} & Sourced)
  | ({kind: 'EvidenceCard'; title: string; text: string; unverifiedNumbers?: string[]} & Sourced)
  | ({kind: 'ClauseQuote'; clause: string; quote: string} & Sourced)
  | ({kind: 'ValueCompare'; label: string; a: {doc: string; value: string}; b: {doc: string; value: string}} & Sourced)
  | ({kind: 'ObservationDraft'; severity: FindingSeverity; text: string} & Sourced)
  | ({kind: 'ClauseCompare'; left: {edition: string; text: string}; right: {edition: string; text: string}} & Sourced)
  | ({kind: 'PriorityList'; items: string[]} & Sourced)
  | ({kind: 'FindingCards'; items: FindingCardItem[]} & Sourced);

/** Phase 2: one card per check, built server-side from dpr_findings output (never from model text). */
export type FindingCardItem = {id: string; state: string; title: string; message: string; severity?: string | null;
  values: {label: string; value: string; source: EvidenceSource}[]};

const STATE_WORD: Record<string, string> = {FAIL: 'Failed', MISMATCH: 'Failed', REVIEW: 'Needs review', NEEDS_REVIEW: 'Needs review',
  NOT_EVALUATED: "Couldn't confirm", PASS: 'Passed', MATCHED: 'Passed'};
export const stateWord = (s: string) => STATE_WORD[s.toUpperCase()] ?? s;

export const REGISTERED_KINDS = PART_KINDS;

/** R3 (owner 13 Dec 2026): why a part is Unverified. A number the tools never returned is named; else "no source". */
export function unverifiedReason(part: AnswerPart | undefined): string {
  const nums = part?.kind === 'EvidenceCard' ? part.unverifiedNumbers ?? [] : [];
  return nums.length ? `Number not in the tool data: ${nums.join(', ')}` : 'This sentence has no source';
}

function Body({part, chips = true}: {part: AnswerPart; chips?: boolean}): ReactNode {
  switch (part.kind) {
    case 'FindingList':
      // Gemini parity: a plain bulleted list, bold id first, severity as a small coloured word.
      return (
        <ul className="hy-flist">
          {part.items.map((i, k) => (
            <li key={`${i.id}-${k}`}><b>{i.id}</b> <span className="hy-flist__sev" data-tone={severityTone(String(i.severity))}>{i.severity}</span> {i.text.replace(/^\S+\s·\s/, '')}</li>
          ))}
        </ul>
      );
    case 'EvidenceCard':
      return (
        <VStack gap={0.5}>
          <Text weight="semibold">{part.title}</Text>
          <Text type="supporting">{part.text}</Text>
        </VStack>
      );
    case 'ClauseQuote':
      return (
        <VStack gap={0.5}>
          <Text type="supporting" weight="semibold">{part.clause}</Text>
          <Blockquote>{part.quote}</Blockquote>
        </VStack>
      );
    case 'ValueCompare':
      return (
        <VStack gap={0.5}>
          <Text type="supporting" weight="semibold">{part.label}</Text>
          <div className="hy-compare">
            <span>{part.a.doc}</span><b>{part.a.value}</b>
            <span>{part.b.doc}</span><b>{part.b.value}</b>
          </div>
        </VStack>
      );
    case 'ObservationDraft':
      return (
        <VStack gap={0.5}>
          <HStack gap={1} vAlign="center">
            <Badge label={part.severity} variant={SEVERITY_VARIANT[part.severity]} />
            <Text type="supporting" color="secondary">draft · pending officer review</Text>
          </HStack>
          <Text type="supporting">{part.text}</Text>
        </VStack>
      );
    case 'ClauseCompare':
      return (
        <div className="hy-compare hy-compare--clauses">
          <span>{part.left.edition}</span><span>{part.right.edition}</span>
          <Text type="supporting">{part.left.text}</Text><Text type="supporting">{part.right.text}</Text>
        </div>
      );
    case 'FindingCards':
      return (
        <div className="hy-fcards">
          {part.items.map(i => (
            <div key={i.id} className="hy-fcard" data-state={stateWord(i.state)}>
              <div className="hy-fcard__head">
                <span className="hy-fcard__state">{stateWord(i.state)}</span>
                <span className="hy-mono">{i.id}</span>
              </div>
              <div className="hy-fcard__title">{i.title}</div>
              {i.message ? <div className="hy-fcard__msg">{i.message}</div> : null}
              <div className="hy-fcard__vals">
                {i.values.map((v, k) => (
                  <div key={k} className="hy-fcard__val">
                    <span>{v.label}</span><b className="hy-mono">{v.value || '—'}</b>{chips ? <EvidenceChip source={v.source} /> : null}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      );
    case 'PriorityList':
      return (
        <ol className="hy-trail">
          {part.items.map((t, i) => <li key={i}><Text type="supporting">{t}</Text></li>)}
        </ol>
      );
  }
}

export function AnswerPartView({part, bare = false, chips = true}: {part: AnswerPart; bare?: boolean; chips?: boolean}) {
  if (!(REGISTERED_KINDS as readonly string[]).includes((part as {kind: string}).kind)) {
    return (
      <div className="hy-unverified-block">
        <UnverifiedChip reason="Unregistered answer component: not rendered" />
      </div>
    );
  }
  const sourced = isSourced(part.sources);
  return (
    <div className={sourced ? 'hy-answer-part' : 'hy-answer-part hy-unverified-block'} data-kind={part.kind}>
      {bare ? null : <Text type="supporting" color="secondary">{PART_LABEL[part.kind]}</Text>}
      <div className={sourced ? undefined : 'hy-claim'}><Body part={part} chips={chips} /></div>
      {!sourced && part.kind === 'EvidenceCard' && part.unverifiedNumbers?.length
        ? <p className="hy-unverified-num"><UnverifiedChip reason={unverifiedReason(part)} /> {unverifiedReason(part)}</p> : null}
      {part.kind === 'FindingCards' || !chips ? null : <EvidenceChips sources={part.sources} />}
    </div>
  );
}

const TAG_TITLE: Record<Tag['kind'], string> = {check: 'Check', severity: 'Severity', clause: 'Clause', doc: 'Document', state: 'Result'};

/**
 * Spec 01 AC1.12 + Spec 15 AC15.5/AC15.6: bold lead line, H3 sections with clickable tag pills,
 * inline [n] markers per section, numbered Sources footer; an unresolvable source says "Source not in library".
 */
export function AnswerView({parts, projectId, lead: leadNode}: {parts: AnswerPart[]; projectId?: string; lead?: ReactNode}) {
  const {lead, sections} = shapeAnswer(parts);
  const refs = useDocRefs();
  const {cites, bySection} = numberSources(parts, s => (refs ? resolveDocId(s as EvidenceSource, refs) : null));
  const leadSourced = parts.some(p => p.kind === 'EvidenceCard' && p.text === lead && isSourced(p.sources));
  const leadReason = unverifiedReason(parts.find(p => p.kind === 'EvidenceCard' && p.text === lead));
  const findings = parts.flatMap(p => (p.kind === 'FindingCards' ? p.items : []));
  if (findings.length) {
    // Owner 13 Dec 2026 (Gemini/ChatGPT parity): one short line per check, one PDF chip each; detail lives in the Sources sheet.
    // Owner 13 Dec 2026 (later): the answer must say WHY. The model's own explanation lines (each matched to its finding's
    // pages, numbers grounded) are the lines; the tool-built check lines are the fallback, limited to the checks the lead names.
    const explained = parts.filter((p): p is Extract<AnswerPart, {kind: 'EvidenceCard'}> => p.kind === 'EvidenceCard' && !!p.text && p.text !== lead);
    const ids = new Set([...(lead ?? '').matchAll(/\b[A-Z]{2,5}-[A-Z]?\d+[a-z]?\b/g)].map(m => m[0]));
    const named = ids.size ? findings.filter(f => ids.has(f.id)) : findings;
    return (
      <div className="hy-answer hy-answer--brief">
        {lead ? <p className={leadSourced ? 'hy-answer__lead' : 'hy-answer__lead hy-claim'}><strong>{leadNode ?? lead}</strong>{leadSourced ? null : <> <UnverifiedChip reason={leadReason} />{leadReason.startsWith('Number') ? <span className="hy-unverified-num"> {leadReason}</span> : null}</>}</p> : null}
        <ul className="hy-brief">
          {explained.length
            ? explained.map((p, k) => (
              <li key={`m-${k}`} className={isSourced(p.sources) ? undefined : 'hy-claim'}>{p.text}{' '}
                {isSourced(p.sources) ? <SrcChip sources={(p.sources ?? []) as EvidenceSource[]} /> : <UnverifiedChip reason={unverifiedReason(p)} />}</li>))
            : mergeLines(named).map((l, k) => <li key={`${l.id}-${k}`}><b>{l.id}</b> {l.text} <SrcChip sources={l.srcs} /></li>)}
        </ul>
      </div>
    );
  }
  return (
    <div className="hy-answer">
      {lead ? <p className={leadSourced ? 'hy-answer__lead' : 'hy-answer__lead hy-claim'}><strong>{leadNode ?? lead}</strong>{leadSourced ? null : <> <UnverifiedChip reason={leadReason} />{leadReason.startsWith('Number') ? <span className="hy-unverified-num"> {leadReason}</span> : null}</>}</p> : null}
      {sections.map((sec, i) => (
        <section key={i} className="hy-answer__sec">
          <h3 className="hy-answer__h">{sec.heading}</h3>
          {sec.tags.length ? (
            <div className="hy-answer__tags">
              {sec.tags.map(t => {
                const href = projectId ? tagHref(t, projectId) : null;
                const props = {className: 'hy-tag', 'data-k': t.kind, 'data-tone': t.kind === 'severity' ? severityTone(t.label) : undefined, title: `${TAG_TITLE[t.kind]}: ${t.label}`};
                return href ? <a key={`${t.kind}:${t.label}`} href={href} {...props}>{t.label}</a> : <span key={`${t.kind}:${t.label}`} {...props}>{t.label}</span>;
              })}
            </div>
          ) : null}
          {/* Gemini parity (owner 13 Dec 2026): no per-value source rows in the answer; the section pill and the Sources sheet carry them. */}
          {sec.parts.map((p, k) => (p.kind === 'EvidenceCard' && !p.text
            ? null
            : <AnswerPartView key={k} part={p} bare chips={false} />))}
          {bySection[i]?.length ? <SectionPill cites={bySection[i].map(n => cites[n - 1])} /> : null}
        </section>
      ))}
      {/* Gemini parity: the numbered list lives in the Sources sheet (action row), not under every answer. */}
    </div>
  );
}

/** Gemini "Wikipedia + 2" pill: the section's first document and how many more; hover lists them all. */
type FindingItem = Extract<AnswerPart, {kind: 'FindingCards'}>['items'][number];
function briefLine(i: FindingItem): string {
  const vals = i.values.filter(v => v.value && !/^[{[]/.test(String(v.value).trim()));
  const a = vals[0], b = vals[1];
  const da = (a?.source as EvidenceSource | undefined)?.doc, db = (b?.source as EvidenceSource | undefined)?.doc;
  if (a && b && da && db && briefDoc(da) !== briefDoc(db)) {
    const label = a.label.charAt(0).toUpperCase() + a.label.slice(1);
    return `${label} is ${a.value} in ${briefDoc(da)} but ${b.value} in ${briefDoc(db)}.`;
  }
  return `${i.title.replace(/[.:]\s*$/, '')}.`;
}

function mergeLines(items: FindingItem[]): {id: string; text: string; srcs: EvidenceSource[]}[] {
  const out: {id: string; text: string; srcs: EvidenceSource[]}[] = [];
  for (const i of items) {
    const text = briefLine(i);
    const srcs = i.values.map(v => v.source as EvidenceSource | undefined).filter((s): s is EvidenceSource => !!s?.doc);
    const same = out.find(o => o.id === i.id && o.text === text);
    if (same) same.srcs.push(...srcs); else out.push({id: i.id, text, srcs});
  }
  return out;
}

function SrcChip({sources}: {sources: EvidenceSource[]}) {
  const uniq: EvidenceSource[] = [];
  for (const s of sources) if (!uniq.some(u => u.doc === s.doc && u.page === s.page)) uniq.push(s);
  if (!uniq.length) return null;
  const f = uniq[0];
  const all = uniq.map(s => `${briefDoc(s.doc)}${typeof s.page === 'number' ? ` p${s.page}` : ''}`).join('\n');
  return (
    <OpenSource source={f} className="hy-srcchip" title={all}>
      <PdfIcon size={11} />{briefDoc(f.doc)}{typeof f.page === 'number' ? <span className="hy-srcchip__pg">p{f.page}</span> : null}{uniq.length > 1 ? <span className="hy-srcchip__more">+{uniq.length - 1}</span> : null}
    </OpenSource>
  );
}

function SectionPill({cites}: {cites: Cite[]}) {
  const label = sourcePill(cites.map(c => ({doc: c.doc, page: c.page})));
  if (!label) return null;
  const all = cites.map(c => (c.resolved ? c.label : `${c.doc}: Source not in library`)).join('\n');
  return <span className="hy-gem__pill" data-resolved={cites.every(c => c.resolved) ? 'true' : 'false'} title={all}>{label}</span>;
}

/** Parts that may be counted or exported: registered and sourced only. */
export function countableParts(parts: AnswerPart[]): AnswerPart[] {
  return parts.filter(p => (REGISTERED_KINDS as readonly string[]).includes(p.kind) && isSourced(p.sources));
}
