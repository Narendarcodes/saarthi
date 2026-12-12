---
name: dpr-checks
description: Answer why DPR checks failed, what differs between documents, or what to review first, from dpr_findings with a document and page on every line.
---
1. Call `dpr_findings` once with the task's project id. Only if a line needs more, call `dpr_facts` (parameter_code prefix) or `dpr_standards_search` (edition IRC:37-2018); `dpr_evidence_search` is a last resort.
2. Plain text, 6 lines at most in total even when more checks failed: the 6 worst Failed checks, then Inconclusive (Passed only if asked). No preamble or summary.
3. Each line: `RULE_ID: what differs, both values exactly as given [document p.N]`, N being the evidence row's `page`.
4. Never state a value, page or outcome not in a tool result; if nothing fits, reply `No source found in the project or standards corpus.`
