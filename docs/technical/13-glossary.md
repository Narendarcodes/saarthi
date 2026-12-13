# 13. Glossary

Terms as used in the code. Where a definition comes from Indian highway practice and not from the code, it says so.

| Term | Meaning | Where it appears |
|---|---|---|
| **DPR** | Detailed Project Report: the consultant's report set for a highway project (main report, traffic, pavement, schedules, drawings) | `README.md:5` |
| **NHAI** | National Highways Authority of India, the reviewing authority | `README.md:5-6` |
| **MoRTH** | Ministry of Road Transport and Highways. Issues circulars and the DPR checklist used in `morthChecklist.ts` | `ui/workbench/src/review/morthChecklist.ts:1-5` |
| **IRC** | Indian Roads Congress. Publishes codes such as IRC:37-2018 (flexible pavement design) | `standards.py:1` |
| **IRC:37-2018** | The first standard ingested. The printed identity is used, never the URL (which says 2019) | `standards.py:1-4` |
| **TCS** | Typical Cross Section. A TCS **drawing** shows the road cross-section, and the TCS **schedule** lists which TCS applies to which chainage range | `router.py:7`, `xdoc.py:5` |
| **Chainage** | Distance along the alignment, printed `km+metres` (for example `123+450`). `chainage_to_m` converts it to metres | `normalize.py:40`, `hyperion_gpu_pipeline.py:326` |
| **P&P / Plan & Profile** | Drawing sheets with the plan view and the vertical profile (HIP chainage, FRL, curves, structures) | `router.py:87-88`, `hyperion_gpu_pipeline.py:332-334` |
| **Schedule A / B / C / D** | Concession-agreement schedules. Here: B = development and chainage-wise works (the reference document for XDOC-01), C = project facilities, D = specifications and standards. A's meaning is not stated in code | `xdoc.py:25-26`, `hyperion_gpu_pipeline.py:335-338` |
| **EPC / HAM** | Engineering-Procurement-Construction / Hybrid Annuity Mode contract types. "HYBRID ANNUITY MODE" is a router signal, and the BOQ RECAP sheet is `RECAP (EPC)` | `router.py:92`, `boq.py:357` |
| **VDF** | Vehicle Damage Factor (abbreviation expansion in RAG) | `rag.py:16` |
| **LDF** | Lateral Distribution Factor | `rag.py:16` |
| **MSA** | Million Standard Axles: cumulative design traffic | `rag.py:16`, `t2p.py:66-82` |
| **CVPD** | Commercial Vehicles Per Day | `rag.py:17` |
| **CBR** | California Bearing Ratio (subgrade strength) | `rag.py:17` |
| **CTB** | Cement Treated Base | `rag.py:17` |
| **LCV** | Light Commercial Vehicle. The "LCV + Bus VDF swap" is a known merged register row | `ui/workbench/src/review/register.ts:4-5` |
| **PCU** | Passenger Car Unit (router header "PCU PROJECTION") | `router.py:90` |
| **GSB, FRL, HIP** | Granular Sub-Base, Finished Road Level, Horizontal Intersection Point (router vocabulary; expansions from highway practice, not code) | `router.py:86-88` |
| **VUP** | Vehicular Underpass (an example structure type in XDOC-02) | `xdoc.py:8` |
| **BOQ** | Bill of Quantities: the cost workbook with Abstract sheets (Quantity × Rate = Amount) and RECAP | `boq.py:1-9` |
| **Abs sheet** | An Abstract-of-cost sheet (name starting `Abs`) | `boq.py:21` |
| **RECAP** | Summary sheet of sub-estimates and Total Civil Cost | `boq.py:175-191` |
| **LS** | Lump sum item (an amount with no quantity) | `boq.py:155` |
| **T2P** | Traffic-to-Pavement rule module | `t2p.py:1` |
| **XDOC** | Cross-document rule module | `xdoc.py:1` |
| **Fact** | One extracted engineering value with page lineage (`core.engineering_facts`) | `0001_core.sql:50-59` |
| **Finding** | The output of a rule run with evidence links (`validation.findings`) | `0003_validation.sql:33-37` |
| **Lineage contract** | Each finding links to at least one fact and, for clause rules, to a clause | `0003_validation.sql:71-86` |
| **verified / ocr_sourced / conflict / unextracted / human_corrected** | Fact statuses after reconciliation | `reconcile.py:1-15`, `0001_core.sql:56` |
| **Internal consistency rule** | A rule that compares the DPR with itself and needs no standards clause | `0003_validation.sql:12` |
| **Expert confirmed** | A rule or requirement an Admin approved; until then its outcomes show as Review required or "draft rule" | `findings.py:22-25`, `dynreq.py:15` |
| **RRF** | Reciprocal Rank Fusion (k = 60) used in hybrid retrieval | `rag.py:4`, `89` |
| **Printed page** | The page number printed on the page, as distinct from the 0-based PDF page index | `registry.py:101-138` |
| **Replay** | Loading reviewed facts from a benchmark package instead of running engines | `replay.py`, `cli.py:29-30` |
| **DSH** | DeepSeek Harness, the agent runtime this repo is forked from. `dsh --profile headless` runs Ask with the `saarthi` preset | `server/dsh-ask.mjs:1-5` |
| **office-kit / dsoffice** | DSH LibreOffice toolkit used for BOQ engine 2 and cell renders | `tools.py:422-449` |
| **R0 / R1** | Revision labels. R0 is the default registration label, and R1 is the consultant's next revision (none exists yet) | `registry.py:58`, `register.ts:11` |
