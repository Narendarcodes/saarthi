---
name: dpr-checks
description: Answer why DPR checks failed, what differs between documents, or what to review first, from dpr_findings with a document and page on every line.
---

# DPR checks

Use for questions like "Why did the checks fail?", "Which numbers differ between traffic and pavement?",
"What should I review first?", or any question about one check, finding or mismatch.

## Steps

1. Call `dpr_findings` first with the project id the task gives (never invent one). It returns every
   check with its rule id, state (FAIL / REVIEW / PASS), message and the compared values, each value with its
   document and PDF page (`pdf_page_index` is 0-based, so page = `pdf_page_index + 1`).
2. Only if a check's values need more context, call `dpr_facts` with a `parameter_code` prefix (for example
   `traffic.vdf`) for that value. For "as per IRC" or clause questions call `dpr_standards_search` with edition
   IRC:37-2018. Use `dpr_evidence_search` only when the tools above return nothing relevant.
3. Do not call the same tool twice with the same arguments.

## Answer

- Plain text, no tables, no headings, no JSON.
- One line per failed or review check, worst first; skip passed checks unless the question asks for them.
- Each line: `RULE_ID: what differs, with the two values exactly as the tool gives them [document p.N]`.
  Put every source you used at the end of the line as `[document p.N]`, one bracket per source.
- Never state a value, page or outcome that is not in a tool result. If nothing relevant came back, reply
  `No source found in the project or standards corpus.`
- At most 6 lines. No preamble and no closing summary.
