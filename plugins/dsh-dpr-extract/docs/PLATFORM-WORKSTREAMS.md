# Saarthi platform plan: workstreams for parallel agents

Status: **PLAN ONLY, nothing below is built** (written 2026-12-04 by Hark, desk research only, no prototype).
Companion docs: `IMPLEMENTATION-PLAN.md` (DPR extraction, M1-M10), `EVALS.md`, `CODE-REVIEW-dsh-documents.md`,
and in the memory repo `projects/hyperion/UI-PLAN.md` (approved UI v3).
Reconciled 2026-12-04 with the owner's earlier technical handoff ("Saarthi Workbench Technical Handoff", written before the OCR work;
Drive `Agent Workspace/hyperion/2026-12-03-hyperion-workbench-technical-handoff-chatgpt.docx`). Where the two differ, **section 5 below wins**.

## 0. Design rules (apply to every workstream)
1. **Facts and rules decide; vectors find.** A check never passes or fails on embedding similarity. Vectors retrieve
   candidate clauses and pages; a deterministic rule over extracted facts produces the finding.
2. **No source, no claim.** Every finding, answer and UI card carries evidence: `{doc, page, bbox}` for DPR values and
   `{code, edition, clause}` for standards. Anything without one renders UNVERIFIED and is never counted or exported.
3. **Local only.** Embeddings, reranker, LLM and the vector store run on the machine. NHAI data and licensed standards
   never go to git or to a cloud API.
4. **Editions are pinned per project.** A finding cites the edition the project is bound to, not "latest".
5. **One contract per seam** (section 2). Agents can work in parallel because they only meet at these schemas.

## 1. Workstreams (one agent each)
| ID | Workstream | Output | Depends on |
|---|---|---|---|
| W1 | DPR extraction (exists, see IMPLEMENTATION-PLAN) | `facts.json` per document | none |
| W2 | Schedules: structured extraction of agreement Schedules (A site, B development, C facilities, D specifications and standards, others as present) and the DPR Technical Schedules (TCS) | `schedule.json`: chainage-ranged rows (from_km, to_km, item, value, unit, evidence) | W1 facts + table parser |
| W3 | Standards knowledge base (IRC codes, IRC Special Publications, MoRTH Specifications, NHAI circulars) | clause store + vectors + edition registry | licensed copies supplied by the owner |
| W4 | Large-DPR index (search and Ask over thousands of pages) | page and chunk vectors + full-text index, all keyed to page and bbox | W1 text layer |
| W5 | Rule packs and check engine | `findings.json` (rule id, clause, evidence, severity) | W1, W2, W3 |
| W6 | Evidence-based evals | eval harness + gold sets + report per commit | W1-W5 outputs |
| W7 | Generative, dynamic UI (Ask Saarthi sidebar + check cards) | component registry + `ui-spec` renderer | contracts only; mock data first |
| W8 | Packaging as DSH plugins + Model Hub wiring | plugins `dsh-dpr-extract`, `dsh-standards-kb`, `dsh-dpr-index`, `dsh-dpr-checks`, `dsh-evals` | all |

### W2 Schedules
- Treat schedules as **chainage-ranged tables**, not prose. Normalise to `from_km`, `to_km` (decimal km) and keep the source cell bbox.
- Cross-document checks become range joins: for any Km x, what does TCS, Schedule B, pavement design and structure list say (the Corridor screen).
- Continuity rules: no gaps or overlaps in chainage, lengths add up, cross-page tables continue (the TCS p030/p031 case).
- Done when: every TCS row on the 20 benchmark pages is in `schedule.json` with evidence, and the 5 known source inconsistencies still fire through W5.

### W3 Standards knowledge base
- **Licensing first:** IRC codes are sold by the Indian Roads Congress; the owner must supply licensed PDFs, and they stay local. MoRTH Specifications and NHAI circulars are published by the ministry/NHAI. Record source and edition for each file.
- **Clause-aware chunking:** split on the clause hierarchy (e.g. 4.2.3), keep tables and formulas whole, and attach metadata `{code, title, edition, year, clause, parent_clause, page, superseded_by}`.
- **Hybrid retrieval:** BM25/full-text (clause numbers and terms like "MSA" or "CBR" are exact-match words) + dense vectors + a cross-encoder reranker. Return clauses, never free text, to the LLM.
- **Rule extraction is separate and human-checked:** an engineer turns key clauses into machine rules (W5) with the clause id as citation. The KB explains; the rule decides.
- **Edition registry:** a table of code → editions → current/superseded, and a per-project pin (Knowledge Base screen in UI-PLAN).
- Candidate local models (to benchmark in the Model Hub, not decided): multilingual dense embedder (e.g. bge-m3) and reranker (e.g. bge-reranker-v2-m3); both run on CPU at demo scale.
- Done when: on a 50-question labelled set (W6), the correct clause is in the top 5 for at least 90% of questions, and every answer cites `{code, edition, clause}`.

### W4 Large DPR index
- **Index the evidence layer, not raw OCR soup.** Chunks come from W1 (text layer lines, tables as rows, OCR regions with confidence), each with `{doc_sha256, page, bbox[], kind, ocr_used}`.
- Two indexes: a facts DB (SQLite) for checks and joins, and vectors + full-text for search and Ask. Deleting or re-extracting a page re-indexes only that page (keyed by page hash).
- Embedded local vector store (no server): LanceDB or sqlite-vec, chosen by a small benchmark on 1 full DPR volume (index time, query p95, disk). A LanceDB reference already exists somewhere in the hyperion repo (code-search hit, not inspected); the W4 agent checks it first.
- Scale target: one DPR set (about 10-20 volumes, several thousand pages) indexed in under 30 min on the demo machine, query under 500 ms.
- Done when: Ask answers "what is the design MSA for the main carriageway" with the right page and bbox on the NH753B set.

### W5 Rule packs and check engine
- Rules are data (YAML), not code: `id, title, clause_ref{code,edition,clause}, inputs (fact selectors), predicate, severity, message_template`.
- The engine runs over facts and schedules and emits findings with evidence for every input value used.
- The LLM may only draft the observation text from a finding; it cannot create a finding.
- Start with the 7 validator families already in M7, then add standards rules (pavement thickness vs MSA band, lane width, design speed vs terrain, structure clearances), each tied to a clause and human-verified.
- Done when: the 6 known issues fire, and each new rule has a positive and negative test fixture.

### W6 Evidence-based evals
Metrics, all reported per commit with input SHA-256s and labelled "AI first-pass, not gold" until the owner freezes gold:
| Metric | Meaning | Gate |
|---|---|---|
| Auto-accepted wrong | facts accepted without review that are wrong | **0** |
| Evidence precision | cited page+bbox actually contains the value (checked by re-reading the region) | ≥ 98% |
| Fact accuracy / review share | vs the 473 key facts | report |
| Clause retrieval recall@5 | correct clause in top 5 (50-question set) | ≥ 90% |
| Citation correctness | cited `{code, edition, clause}` supports the statement (graded) | ≥ 95% |
| Finding precision / recall | vs known issues and, later, officer decisions | 6/6 known; precision reported |
| Unsupported-claim rate | answer sentences with no evidence | **0** in Register |
Gold sets to build: the 473 facts (owner freeze), 6 known issues, 50 standards questions with clause gold, 30 DPR questions with page gold.

### W7 Generative, dynamic UI
- The server never sends HTML. Checks and Ask return a **ui-spec**: a list of `{component, props, evidence[]}` using only registered components (FindingList, EvidenceCard, ClauseQuote, ValueCompare, ObservationDraft, ClauseCompare, PriorityList from UI-PLAN, plus a generic **CheckResultCard** and **DataTable**).
- **New checks need no UI code:** a rule declares which generic component and fields show its result, so a new rule appears in the Evaluation Centre, Review Desk and Register automatically.
- The renderer validates each spec against its JSON Schema; unknown components or a missing `evidence` render as UNVERIFIED blocks, never as free text.
- Sidebar: assistant-ui tool-UI pattern (each tool result maps to a registered component), on the local LLM route. CopilotKit stays the alternative (open decision).
- Done when: adding a new YAML rule shows a new card in the Evaluation Centre with source chips, with zero frontend changes.

### W8 Packaging
- One DSH plugin per workstream, talking through the contracts. The Python sidecar(s) run through the hardened runner pattern (argv only, env allow-list, caps).
- The Model Hub lists the actually configured models (LLM, OCR engines, embedder, reranker) with role and status.
- dsh-documents: artifacts/compare only, after the owner approves and the 3 blockers are fixed.

## 2. Contracts (agents meet only here)
| Schema | Producer → consumer | Key fields |
|---|---|---|
| `hyperion.dpr.facts/1` | W1 → W2, W4, W5, W7 | see IMPLEMENTATION-PLAN §4 |
| `hyperion.schedule/1` | W2 → W5, W7 | rows with from_km, to_km, item, value, unit, evidence |
| `hyperion.clause/1` | W3 → W5, W7 | code, edition, clause, text, tables, page, superseded_by |
| `hyperion.chunk/1` | W4 → Ask | doc_sha256, page, bbox[], kind, text, ocr_used |
| `hyperion.rule/1` | W5 | id, clause_ref, inputs, predicate, severity, ui |
| `hyperion.finding/1` | W5 → W6, W7 | rule_id, severity, message, evidence[], clause_ref, status |
| `hyperion.ui-spec/1` | W5/Ask → W7 | component, props, evidence[] |
The first task of every agent: write its JSON Schema under `schemas/` with 2 synthetic examples, before any code.

## 3. Order against the deadline (submission 2026-12-07 11:00 IST)
| When | Work (parallel) | Demo-critical cut |
|---|---|---|
| Dec 4 | schemas for all contracts; W1 M8; W7 renderer on mock specs | yes |
| Dec 5 | W2 TCS to schedule.json; W5 engine running the M7 rules from YAML; W3 MoRTH plus 3-5 key IRC codes indexed (owner supplies the files); **fallback decision** | yes |
| Dec 6 | W4 index over the NH753B set; W6 eval report; Ask with citations; **freeze** | partial |
| Dec 7 | submit by 11:00 | — |
After the hackathon: full IRC/MoRTH corpus, held-out gold, officer-decision evals, GPU engines.

## 4. Decisions needed from the owner
1. The ChatGPT handoff for these components: where is it?
2. Which standards and editions are in scope, and can you supply licensed IRC PDFs?
3. Which agreement Schedules matter for the demo (B and C seen in the benchmark)?
4. Vector store: LanceDB vs sqlite-vec (decided by the W4 benchmark unless you have a preference).
5. assistant-ui vs CopilotKit for the sidebar.
6. GPU ≥ 16 GB available?

## 5. Decisions adopted from the technical handoff (override sections 1-4 where they differ)
| Topic | Handoff decision (adopted) | Note |
|---|---|---|
| Knowledge layers | Three authority layers: (1) global standards (IRC, MoRTH, NHAI, with editions, amendments, supersession), (2) project requirements (Technical Schedules A-D, TCS, deviations), (3) the consultancy DPR package. A consultant statement must never be shown as a contract requirement or a code clause | W3 = layer 1, W2 = layer 2, W4 = layer 3; every record carries `source_role` |
| Embeddings | **EmbeddingGemma 2**, text + vision (no audio), one shared 768-d space, cosine. Record types: text_chunk, table_record, formula_record, visual_page, visual_region, each with full provenance. Don't cut dimensions before a retrieval test | Replaces the bge-m3 candidate. Model facts are from the handoff and are unverified here; the W3/W4 agent confirms the model card and prompt prefixes |
| Stores | **PostgreSQL + immutable source files are the source of truth. Qdrant is a rebuildable index.** Exact SQL for numbers, chainages and parameters; never vector search for numeric equality | Replaces LanceDB/sqlite-vec/SQLite in W4 |
| Retrieval | Hybrid BM25 + dense + rerank, metadata filters **before** retrieval (project, source role, doc type, revision, edition, clause, status, effective date), parent-context expansion, and no scanning every collection per query | Same as W3, now binding |
| Chunking | Clause-aware narrative; tables as metadata + rows with headers and units repeated; formulas with the original, normalised expression, variables, units and **verified calculation code kept separately**; drawings keep the page image, labels, regions and crop coordinates | — |
| First evaluation module | **Traffic-to-Pavement Design Consistency Auditor**: traffic category, VDF, growth, design traffic/MSA recomputed deterministically, the traffic location basis, and pavement design traceability (CBR, soil) | The first W5 rule pack. The VDF reversal and axle-load date difference from the sample are its first fixtures |
| Result model | Passed / Review required / Failed / **Inconclusive** (missing or unreadable input) / **Not applicable** (with a reason) | Replaces a plain pass/fail in `hyperion.finding/1` |
| Plugins | dsh-documents: candidate for office files and revision diff (formula caches may be stale, so recalculate separately). dsh-pdf-reader: defer. dsh-vision-toolkit: check egress first. dsh-agent-teams: defer. **dsh-weknora: do not use** (it would compete with our own retrieval) | Consistent with our code review |
| Hardware | The dev laptop has a 4 GB GTX 1650. Never keep several models resident: run one GPU worker sequentially (load → run → save → unload) and batch embeddings | Re-check the hardware before Phase B |
| Upstream | The handoff assumed a 0.1.3-alpha.2 base. **Superseded:** the current base is DSH 0.2.2-rc.5 | — |
| OCR (handoff §7-8) | **Superseded** by the benchmark and the hybrid extraction plan (IMPLEMENTATION-PLAN) | — |

### Revised order for W3-W5 (handoff roadmap phases 2-4, fitted to Dec 7)
1. Canonical ingestion: a file registry with hashes, then pages to facts (W1). Exit: every fact traces to its source page.
2. Multimodal RAG: EmbeddingGemma 2 + Qdrant + BM25 + filters + rerank. Exit: text queries return the right passages, tables and TCS drawing pages, with citations.
3. Traffic-to-Pavement MVP: VDF, growth and MSA checks with test fixtures. Exit: reproducible findings on the NH-753B sample.
