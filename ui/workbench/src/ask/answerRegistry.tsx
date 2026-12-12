import {PART_KINDS, PART_LABEL} from './partLabels';
import type {ReactNode} from 'react';
import {Badge} from '@astryxdesign/core/Badge';
import {Blockquote} from '@astryxdesign/core/Blockquote';
import {HStack} from '@astryxdesign/core/HStack';
import {Text} from '@astryxdesign/core/Text';
import {VStack} from '@astryxdesign/core/VStack';
import {EvidenceChip, EvidenceChips, UnverifiedChip, isSourced, useDocRefs, type EvidenceSource} from '../evidence/EvidenceChip';
import {resolveDocId} from '../evidence/resolve.ts';
import {inlineMarkers, numberSources, severityTone, tagHref, type Cite} from './gemini.ts';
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
  | ({kind: 'EvidenceCard'; title: string; text: string} & Sourced)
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

function Body({part}: {part: AnswerPart}): ReactNode {
  switch (part.kind) {
    case 'FindingList':
      return (
        <VStack gap={1}>
          {part.items.map(i => (
            <HStack key={i.id} gap={1} vAlign="center" wrap="wrap">
              <Badge label={i.severity} variant={SEVERITY_VARIANT[i.severity]} />
              <Text type="supporting">{i.id} · {i.text}</Text>
            </HStack>
          ))}
        </VStack>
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
                    <span>{v.label}</span><b className="hy-mono">{v.value || '—'}</b><EvidenceChip source={v.source} />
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

export function AnswerPartView({part, bare = false}: {part: AnswerPart; bare?: boolean}) {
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
      <div className={sourced ? undefined : 'hy-claim'}><Body part={part} /></div>
      {part.kind === 'FindingCards' ? null : <EvidenceChips sources={part.sources} />}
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
  return (
    <div className="hy-answer">
      {lead ? <p className={leadSourced ? 'hy-answer__lead' : 'hy-answer__lead hy-claim'}><strong>{leadNode ?? lead}</strong>{leadSourced ? null : <> <UnverifiedChip reason="This sentence has no source" /></>}</p> : null}
      {sections.map((sec, i) => (
        <section key={i} className="hy-answer__sec">
          <h3 className="hy-answer__h">{sec.heading}{bySection[i]?.length ? <sup className="hy-cite-mark">{inlineMarkers(bySection[i])}</sup> : null}</h3>
          {sec.tags.length ? (
            <div className="hy-answer__tags">
              {sec.tags.map(t => {
                const href = projectId ? tagHref(t, projectId) : null;
                const props = {className: 'hy-tag', 'data-k': t.kind, 'data-tone': t.kind === 'severity' ? severityTone(t.label) : undefined, title: `${TAG_TITLE[t.kind]}: ${t.label}`};
                return href ? <a key={`${t.kind}:${t.label}`} href={href} {...props}>{t.label}</a> : <span key={`${t.kind}:${t.label}`} {...props}>{t.label}</span>;
              })}
            </div>
          ) : null}
          {sec.parts.map((p, k) => (p.kind === 'EvidenceCard' && !p.text
            ? <div key={k} className="hy-answer__src"><EvidenceChips sources={p.sources} /></div>
            : <AnswerPartView key={k} part={p} bare />))}
          {bySection[i]?.length ? <div className="hy-cite-chips">{bySection[i].map(n => <CiteChip key={n} c={cites[n - 1]} />)}</div> : null}
        </section>
      ))}
      {cites.length ? (
        <footer className="hy-answer__sources" aria-label="Sources">
          <h3 className="hy-answer__h">Sources</h3>
          <ol>{cites.map(c => <li key={c.n} data-resolved={c.resolved ? 'true' : 'false'}>{c.resolved ? c.label : <><span>{c.doc}</span> · <em>Source not in library</em></>}</li>)}</ol>
        </footer>
      ) : null}
    </div>
  );
}

function CiteChip({c}: {c: Cite}) {
  return <span className="hy-cite" data-resolved={c.resolved ? 'true' : 'false'} title={c.resolved ? c.label : `${c.doc}: Source not in library`}>{c.n}</span>;
}

/** Parts that may be counted or exported: registered and sourced only. */
export function countableParts(parts: AnswerPart[]): AnswerPart[] {
  return parts.filter(p => (REGISTERED_KINDS as readonly string[]).includes(p.kind) && isSourced(p.sources));
}
