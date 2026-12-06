# Saarthi rev 5 brief (owner, verbatim)

Status: RECORDED ONLY, NOT YET APPLIED. Received 2026-12-04 12:32 IST from Narendar. The Hark agent stored it without review or analysis because of the daily usage limit (79% against the 85% stop).
Next agent: read this, review it against ARCHITECTURE.md rev 4 (feat/dpr-extract c9eb3442), then produce rev 5 of ARCHITECTURE.md, IMPLEMENTATION-PLAN.md and EVALS.md, the frozen and open decisions, a Mermaid diagram and a handoff. Docs only, no product code.
Owner also asked: find anything missing in the RAG design. Candidate gaps the Hark agent noted, unreviewed:
- embedding model, version and dimension on each row, with re-embedding when the model changes
- invalidate chunks when a document revision is superseded
- standards amendment and errata supersession
- OCR-confidence weighting
- char-offset and bbox citation spans
- a retrieval gold set
- a reranker decision
- table-to-text summaries
- abstain when retrieval comes back empty
- per-query logging and latency
- Hindi and Gujarati text handling

---

# SAARTHI — ARCHITECTURE REVISION & RAG DESIGN UPDATE

## ROLE

Act as the Principal Software Architect for Saarthi, an AI-assisted NHAI DPR evaluation platform.

Owner: Narendar  
Project: NHAI Hackathon 8.0  
Deployment: Fully local  
Objective: Update the existing architecture and implementation plan to reflect the decisions below.

**This task is architecture and documentation work. Do not start product implementation.**

## 1. READ FIRST

Inspect the latest versions of:

1. Memory repository: `Narendarcodes/memory`
   - `AGENTS.md`
   - `MEMORY.md`
   - `projects/_index.md`
   - `projects/hyperion/STATUS.md`
   - `projects/hyperion/UI-PLAN.md`
   - Latest architecture and extraction plans.

2. Saarthi repository:
   - Current branch and commit.
   - `plugins/dsh-dpr-extract/docs/ARCHITECTURE.md`
   - `IMPLEMENTATION-PLAN.md`
   - `EVALS.md`
   - Relevant plugin manifests and DSH integration documentation.

Do not assume previous architecture revisions are the latest.

Respect repository instructions and never modify master.

## 2. EXTRACTION ARCHITECTURE

Preserve the hybrid extraction pipeline.

### Stage 1: Baseline extraction
- PyMuPDF and pdfplumber.
- Native PDF text extraction.
- PDF health checks.
- Page-coordinate preservation.
- Table and text-layer quality assessment.

### Stage 2: Page classification
Classify pages into:
- Report/text pages.
- Tabular schedules.
- Engineering drawings.
- Diagrams and maps.
- Other document types.

### Stage 3: Selective extraction

Retain:
- Xiaomi OCR-0 with region detection for tabular data and technical schedules.
- IBM Granite Docling 2B for engineering drawings and complex document extraction.

Remove from the MVP:
- OvisOCR.
- RapidOCR.

Do not introduce additional OCR models without benchmark evidence.

### Stage 4: Targeted visual interpretation
Use the selected local LLM's visual capability only when extracted evidence is insufficient or complex diagrams require interpretation.

### Stage 5: Reconciliation
- Normalize extracted values.
- Preserve original values and units.
- Compare overlapping sources.
- Record discrepancies.
- Preserve source page, bounding boxes and extraction provenance.

## 3. RAG ARCHITECTURE — MAJOR REVISION

Implement two logically separate retrieval corpora.

### A. Project Evidence Corpus

Contains selectively indexed information extracted from:
- DPR reports.
- Traffic survey reports.
- Pavement design reports.
- Technical schedules.
- Supporting documents.

Index narrative text and contextual technical descriptions.

Do not blindly embed every numerical fact, table cell, image or drawing.

Structured engineering values belong in relational tables and must be queried through SQL.

Drawing images and bounding boxes remain accessible through document storage and evidence references.

### B. Standards Corpus

Contains:
- IRC codes.
- MoRTH specifications.
- NHAI circulars.
- Other applicable technical provisions.

Use clause-aware chunking.

Preserve:
- Standard ID.
- Edition.
- Clause number.
- Subclause.
- Page reference.
- Original source.
- Amendment information.
- Verification status.
- Applicability metadata.

Never merge different editions into indistinguishable chunks.

### C. Shared retrieval infrastructure

Use:
- PostgreSQL as the primary database.
- PostgreSQL full-text search (`tsvector`).
- pgvector for semantic retrieval.
- Reciprocal Rank Fusion for combining rankings.
- Metadata filtering.

Do not deploy Qdrant in the MVP.

Use EmbeddingGemma 2 on CPU, subject to retrieval benchmarking and memory testing.

### D. Query routing

Implement three retrieval paths:

1. Project evidence retrieval.
2. Standards clause retrieval.
3. Combined evidence + standards retrieval.

The router should determine the necessary retrieval scope.

Examples:

- "What traffic value was proposed?" → SQL/project evidence.
- "Which clause governs this parameter?" → Standards retrieval and applicability lookup.
- "Is the proposed parameter compliant?" → Project fact + verified rule + supporting clause.

Do not execute searches across every corpus for every request.

Keep retrieval top-k small and configurable.

## 4. INGESTION AND DOCUMENT REGISTRATION

Separate registration from ingestion.

Document registration:
- Project ID.
- Document ID.
- SHA-256.
- Document type.
- Revision.
- Source.
- Upload timestamp.
- Processing status.

Project ingestion:
- Register document.
- Inspect and classify pages.
- Extract text and structures.
- Route pages to appropriate engines.
- Normalize artifacts.
- Save facts.
- Create selective retrieval chunks.
- Generate embeddings where applicable.
- Preserve lineage.

Standards ingestion must be a separate pipeline.

It should:
- Register standards and editions.
- Extract clause hierarchy.
- Preserve tables and formulas.
- Create clause-aware chunks.
- Index the content.
- Require expert verification before rules become executable.

New or updated documents must trigger incremental processing rather than rebuilding the entire knowledge base.

## 5. STANDARDS APPLICABILITY AND VALIDATION PLUGINS

Introduce a dedicated standards applicability resolver.

Its responsibility is to identify which verified standard and clause apply to an extracted engineering parameter.

Inputs:
- Engineering parameter.
- Value and unit.
- Project type.
- Design context.
- Referenced standards.
- Applicable edition.

Processing:
1. Identify candidate standards.
2. Retrieve candidate clauses.
3. Check applicability metadata.
4. Match against verified rule cards.
5. Return the applicable rule or request human review.

Possible outcomes:
- MATCHED.
- NEEDS_REVIEW.
- NOT_EVALUATED.

Introduce separate responsibilities:

- `dpr_standards_search`
- `dpr_applicability`
- `dpr_validate`

The LLM must not invent clauses or independently approve engineering rules.

Deterministic Python validation remains authoritative.

Every finding must retain:
- Rule ID.
- Clause and edition.
- Input values.
- Formula and threshold.
- Result.
- Source evidence.
- Review status.

## 6. LOCAL LLM — NOT YET FINALIZED

Do not hardcode an LLM checkpoint into the architecture.

Keep model selection configurable.

Qwen3.5-4B is a candidate for benchmarking, not a frozen decision.

Evaluate:
- Tool-calling reliability.
- Structured JSON output.
- Reasoning quality.
- Visual interpretation.
- Peak VRAM.
- Quantized inference performance.
- Local serving compatibility.

The selected LLM will be responsible for:
- Tool orchestration.
- User interaction.
- Query routing.
- Explaining findings.
- Summarizing evidence.

It must not replace deterministic engineering checks.

IBM Granite Docling 2B remains a separate extraction engine, not the assumed LLM brain.

## 7. GPU LIFECYCLE MANAGER

All inference must run locally.

Implement a sequential GPU execution architecture:

Load model → Execute task → Persist output → Release references → Stop worker → Verify VRAM release → Load next model.

Models:
- Xiaomi OCR-0.
- IBM Granite Docling 2B.
- Selected LLM.

Only one GPU inference worker should be active at a time.

Run EmbeddingGemma 2 on CPU initially.

The lifecycle manager must handle failures, timeouts, worker termination and VRAM verification.

Do not assume `torch.cuda.empty_cache()` alone guarantees memory release.

## 8. DSH CHAT MODES AND PLUGINS

Inspect the exact three chat modes available in the installed DSH version.

Determine which is the fastest and use it as the default interaction mode for routine Saarthi operations.

Do not confuse chat modes with agent presets or marketplace plugins.

Evaluate:
- Fastest chat mode.
- Standard fallback.
- Any deeper mode for explicitly requested analysis.
- PTC for multi-tool orchestration.
- Fast Mode plugin for interaction overhead reduction.

Verify actual installed DSH version and compatibility before proposing configuration changes.

Investigate existing marketplace candidates:
- dsh-knowledge.
- dsh-documents.
- DSH Document Reader.
- Other relevant document retrieval and compliance plugins.

For each candidate, verify:
- Exact version.
- DSH peer compatibility.
- Licence.
- Local versus external data processing.
- Whether it duplicates existing Saarthi capabilities.

Do not introduce marketplace dependencies unless they provide a clear advantage.

Saarthi's domain-specific extraction, standards applicability and validation remain its own plugins.

## 9. POSTGRESQL DATA MODEL

Define the logical schema for:

- Projects.
- Source documents.
- Document revisions.
- Ingestion runs.
- Page classifications.
- Extracted artifacts.
- Engineering facts.
- Project retrieval chunks.
- Standard documents.
- Standard editions.
- Standard clauses/chunks.
- Verified validation rules.
- Project-standard applicability.
- Validation runs.
- Findings.
- Evidence links.
- Review decisions.
- Lineage events.

Use appropriate foreign keys and project/revision scoping.

Keep project evidence and standards retrieval logically separated.

Avoid unnecessary duplication of standards across projects.

## 10. UPDATED ARCHITECTURE DIAGRAM

Produce a Mermaid architecture diagram showing:

1. NHAI project inputs.
2. Registration and ingestion.
3. Page classification.
4. Hybrid extraction.
5. Reconciliation and canonical facts.
6. PostgreSQL storage.
7. Project Evidence Corpus.
8. Standards Corpus.
9. Minimal RAG retrieval.
10. Standards applicability resolver.
11. Deterministic engineering validation.
12. Local LLM orchestration.
13. DSH chat modes and plugin layer.
14. Human review dashboard.
15. Evidence lineage and evaluation report.
16. Sequential GPU lifecycle manager.

Clearly show which components use GPU and CPU.

Show that project evidence and standards share PostgreSQL infrastructure but remain separate logical retrieval scopes.

## 11. EVALUATION REQUIREMENTS

Update the evaluation plan to measure:

- Extraction accuracy.
- Table extraction accuracy.
- Drawing interpretation accuracy.
- Numerical fact accuracy.
- Retrieval precision and recall.
- Clause applicability accuracy.
- Deterministic validation correctness.
- Evidence traceability.
- End-to-end latency.
- Peak VRAM.
- VRAM release reliability.

Use human-verified gold data.

Do not use the LLM as the sole judge.

## 12. DELIVERABLES

Update:

1. `ARCHITECTURE.md` with the complete revised architecture.
2. `IMPLEMENTATION-PLAN.md` with updated phases and dependencies.
3. `EVALS.md` with updated retrieval, validation and model evaluation.
4. A clear list of frozen decisions and unresolved decisions.
5. A Mermaid diagram.
6. A concise handoff explaining architectural changes.

Do not write product code in this task.

Do not silently discard previous working components or benchmark results.

Separate:
- Hackathon MVP requirements.
- Post-hackathon extensions.

Report each operation as completed, failed, blocked or unverified.

Do not claim implementation is complete merely because architecture documentation has been updated.
