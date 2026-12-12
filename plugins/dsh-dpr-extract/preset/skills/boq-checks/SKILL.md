---
name: boq-checks
description: Answer questions about the cost estimate (BOQ) workbook (TCS lengths, item Quantity x Rate = Amount, RECAP totals) from dpr_boq_findings, with a Sheet!Cell on every line.
---
1. Call `dpr_boq_findings` once with the task's project id; call `dpr_boq_items` (with `sheet` and/or `state`) only when a line needs item rows.
2. Plain text, 6 lines at most: Failed checks first, then Review required (Passed only if asked). No preamble or summary.
3. Each line: `CHECK_ID: what is wrong, every number copied digit for digit from the result [Sheet!Cell]`; cite only [Sheet!Cell], never `[document p.N]`; never add, subtract, round, convert or re-group a number.
4. If the result has no workbook, reply `No cost workbook checked yet.`; never state a number, cell or outcome that is not in a tool result.
