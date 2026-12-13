"""Spec 14 (BOQ cost check, min scope): read a consultant cost workbook (xlsx) and run deterministic checks.

Engine 1 of 2. Every number here is computed in Python ``Decimal`` from cell values; no LLM is involved.
Engine 2 is DSH office-kit ``recalculate()`` (LibreOffice). ``build_checks_xlsx()`` writes every computed number as a live
formula over cited inputs; office-kit recalculates it and ``read_engine2()`` compares. A check is final only when both engines agree.

Every check result carries ``formula`` (text), ``inputs`` (each with a ``'Sheet'!Cell`` ref or fact id and its value),
and ``computed``, so the assistant quotes and never recomputes. Workbook files never enter git; snapshots live
under HYPERION_BOQ_DIR (default ~/.saarthi/boq).
"""
from __future__ import annotations

import hashlib
import json
import os
import re
from dataclasses import dataclass, field
from decimal import Decimal, InvalidOperation
from pathlib import Path

ABS_RE = re.compile(r"^(abs|abs\.)[\s\-.]", re.I)
REF_RE = re.compile(r"(?:'([^']+)'|([A-Za-z0-9_.]+))!\$?([A-Z]{1,3})\$?(\d+)")
SINGLE_REF_RE = re.compile(r"^=\+?(?:'([^']+)'|([A-Za-z0-9_.]+))!\$?([A-Z]{1,3})\$?(\d+)$")
CONST_RE = re.compile(r"^=\+?[\d.\s]+(?:[*/+\-][\d.\s]+)+$")
PCT_RE = re.compile(r"^=\+?\$?([A-Z]{1,3})\$?(\d+)\s*\*\s*([\d.]+)%$")
ROUNDUP_RE = re.compile(r"ROUNDUP\([^,]+,\s*([\d.]+)\)", re.I)
TOL_ARITH = Decimal("1")  # D4 (owner, 13 Dec 2026): Rs 1 per item; ROUND/ROUNDUP at totals reported as rounding.


def D(v) -> Decimal | None:
    if v is None or isinstance(v, bool):
        return None
    if isinstance(v, (int, float)):
        return Decimal(str(v))
    try:
        return Decimal(str(v).replace(",", "").strip())
    except (InvalidOperation, ValueError):
        return None


def ref(sheet: str, col: str, row: int) -> str:
    return f"'{sheet}'!{col}{row}"


def col_letter(i: int) -> str:
    s = ""
    while i:
        i, r = divmod(i - 1, 26)
        s = chr(65 + r) + s
    return s


@dataclass
class Book:
    path: str
    sha256: str
    sheets: list[str]
    f: object  # openpyxl workbook, formulas
    v: object  # openpyxl workbook, cached values
    errors: list[dict] = field(default_factory=list)

    def formula(self, sheet, cell):
        x = self.f[sheet][cell].value
        return x if isinstance(x, str) and x.startswith("=") else None

    def value(self, sheet, cell):
        return self.v[sheet][cell].value


def open_book(path: str) -> Book:
    from openpyxl import load_workbook
    p = Path(path)
    if p.suffix.lower() != ".xlsx":
        raise ValueError("only .xlsx workbooks are accepted (xlsm/xlsb/xls/encrypted are rejected)")
    sha = hashlib.sha256(p.read_bytes()).hexdigest()
    f = load_workbook(p, data_only=False)
    v = load_workbook(p, data_only=True)
    return Book(str(p), sha, list(f.sheetnames), f, v)


# ---------- import ----------

def _header(ws, max_rows=12):
    """Find the row naming Quantity, Rate and Amount; return (row, {qty, unit, rate, amount, desc, sr})."""
    for r in range(1, min(ws.max_row, max_rows) + 1):
        cols = {}
        for c in range(1, min(ws.max_column, 25) + 1):
            t = str(ws.cell(r, c).value or "").strip().lower()
            if not t:
                continue
            if t.startswith("quantity") or t == "qty":
                cols.setdefault("qty", c)
            elif t.startswith("rate"):
                cols.setdefault("rate", c)
            elif t.startswith("amount"):
                cols.setdefault("amount", c)
            elif t.startswith("description"):
                cols.setdefault("desc", c)
            elif t.startswith("unit") and "unit" not in cols:
                cols["unit"] = c
            elif t.startswith("sr") or t.startswith("s.no") or t.startswith("item no"):
                cols.setdefault("sr", c)
        if {"qty", "rate", "amount"} <= cols.keys():
            return r, cols
    return None, None


def abs_sheet(book: Book, name: str) -> dict:
    wf, wv = book.f[name], book.v[name]
    hr, cols = _header(wf)
    out = {"sheet": name, "header_row": hr, "items": [], "totals": [], "skipped": []}
    if not hr:
        out["skipped"].append({"reason": "no Quantity/Rate/Amount header in first 12 rows"})
        return out
    A, Q, R = col_letter(cols["amount"]), col_letter(cols["qty"]), col_letter(cols["rate"])
    seen_total = False
    for r in range(hr + 1, wf.max_row + 1):
        labels = " ".join(str(wf.cell(r, c).value or "") for c in range(1, min(cols["amount"], 6)))
        af = wf[f"{A}{r}"].value
        av = D(wv[f"{A}{r}"].value)
        qv, rv = D(wv[f"{Q}{r}"].value), D(wv[f"{R}{r}"].value)
        # column-number row under the header (1 2 3 ...): skip (plan F4)
        if r == hr + 1 and all(isinstance(wf.cell(r, c).value, int) and wf.cell(r, c).value < 20 for c in cols.values() if wf.cell(r, c).value is not None) and wf.cell(r, cols["qty"]).value is not None:
            continue
        low = labels.lower()
        # Total rows can carry their figure in the amount column or one column to its left (G vs H).
        tot_cell = None
        for cc in (cols["amount"], cols["amount"] - 1):
            fv = wf.cell(r, cc).value
            if isinstance(fv, str) and re.search(r"(SUM|ROUND)", fv, re.I):
                tot_cell = col_letter(cc)
                break
        if ("total" in low or "say" in low) and tot_cell:
            seen_total = True
            out["totals"].append({"row": r, "label": labels.strip()[:60], "ref": ref(name, tot_cell, r),
                                  "formula": wf[f"{tot_cell}{r}"].value, "value": str(D(wv[f"{tot_cell}{r}"].value))})
            continue
        if af is None and av is None:
            continue
        if seen_total:  # memo rows below the sheet total (e.g. =G31 summaries) are not BOQ items
            out["skipped"].append({"row": r, "reason": "below sheet total", "ref": ref(name, A, r)})
            continue
        desc = str(wv.cell(r, cols["desc"]).value or "")[:160] if "desc" in cols else ""
        unit = str(wv.cell(r, cols["unit"]).value or "") if "unit" in cols else ""
        err = any(isinstance(x, str) and "#REF!" in x for x in (af, wf[f"{Q}{r}"].value, wf[f"{R}{r}"].value))
        out["items"].append({
            "sheet": name, "row": r, "sr": str(wv.cell(r, cols["sr"]).value or "") if "sr" in cols else "",
            "description": desc, "unit": unit,
            "qty": None if qv is None else str(qv), "rate": None if rv is None else str(rv), "amount": None if av is None else str(av),
            "qty_ref": ref(name, Q, r), "rate_ref": ref(name, R, r), "amount_ref": ref(name, A, r),
            "amount_formula": af if isinstance(af, str) and af.startswith("=") else None,
            "amount_is_formula": isinstance(af, str) and af.startswith("="),
            "ref_error": err,
            "kind": "LS" if qv is None and av is not None else "item",
        })
    return out


TCS_COLS = {"from": 2, "to": 3, "length": 4, "tcs_id": 5}  # the NH753B layout (columns B-E)


def tcs_rows(book: Book, sheet="TCS Schedule", cols: dict | None = None) -> list[dict]:
    """TCS rows. ``cols`` ({from, to, length, tcs_id}: 1-based column numbers) come from the sheet locator when
    the workbook uses another layout; the default is the NH753B one."""
    if sheet not in book.sheets:
        return []
    k = {**TCS_COLS, **(cols or {})}
    wf, wv = book.f[sheet], book.v[sheet]
    rows = []
    for r in range(1, wf.max_row + 1):
        b, c = D(wv.cell(r, k["from"]).value), D(wv.cell(r, k["to"]).value)
        if b is None or c is None or b < 1000:
            continue
        ln = D(wv.cell(r, k["length"]).value)
        lf = wf.cell(r, k["length"]).value
        rows.append({"row": r, "from_m": str(b), "to_m": str(c), "length": None if ln is None else str(ln),
                     "length_formula": lf if isinstance(lf, str) else None,
                     "tcs_id": str(wv.cell(r, k["tcs_id"]).value or "")[:20], "ref": ref(sheet, col_letter(k["from"]), r)})
    return rows


def _tcs_check(book: Book):
    """Deterministic sanity for a located TCS sheet: at least 3 rows below the header with from/to chainages in
    metres (>= 1000) and to > from."""
    def check(sheet, hr, cols):
        w = book.v[sheet]
        ok = 0
        for r in range(hr + 1, (w.max_row or 0) + 1):
            b, c = D(w.cell(r, cols["from"]).value), D(w.cell(r, cols["to"]).value)
            ok += bool(b is not None and c is not None and b >= 1000 and c > b)
        return None if ok >= 3 else f"fewer than 3 rows under the headers in {sheet!r} have from/to chainages in metres with to > from"
    return check


def _recap_check(book: Book):
    def check(sheet, hr, cols):
        w = book.v[sheet]
        for r in range(hr + 1, (w.max_row or 0) + 1):
            if str(w.cell(r, cols["label"]).value or "").strip().lower().startswith("total civil cost"):
                return None
        return f"no 'Total Civil Cost' line under the label column of {sheet!r}"
    return check


def locate_sheets(book: Book, llm, recap_sheet: str = "RECAP (EPC)") -> dict:
    """Fixed NH753B sheet names first (no model); the sheet locator only for a sheet that is not there under that
    name and only when a model is allowed. Returns {"tcs": {...}, "recap": {...}} with located_by and provenance."""
    from . import locator
    out = {}
    targets = (("tcs", "TCS Schedule", "the TCS (typical cross-section) schedule: one row per stretch with from and to chainage in metres, length and TCS type",
                {"from": "from chainage (m)", "to": "to chainage (m)", "length": "length (m)", "tcs_id": "TCS type / id"}, _tcs_check(book)),
               ("recap", recap_sheet, "the recapitulation / abstract of cost sheet listing each bill and the Total Civil Cost line",
                {"label": "description of each bill / cost line", "amount": "amount (current estimate)"}, _recap_check(book)))
    for key, fixed, describe, columns, check in targets:
        if fixed in book.sheets:
            out[key] = {"located_by": "name", "sheet": fixed}
        elif llm is None:
            out[key] = {"located_by": None, "reason": f"sheet {fixed!r} not found and no model allowed"}
        else:
            r = locator.locate_sheet(llm, describe, columns, book, check=check, target=f"BOQ/{key}")
            loc = r["location"]
            out[key] = ({"located_by": "llm", **loc, "model": r["model"], "attempts": r["attempts"]} if loc else
                        {"located_by": None, "reason": f"locator: {r['reason']}", "model": r["model"], "attempts": r["attempts"]})
    return out


def recap(book: Book, sheet: str, label_col: int = 2, amount_col: int = 3) -> dict:
    """Recap lines. Label/amount columns default to the NH753B layout (B, C); the old-estimate / difference columns
    (F, G) are read only in that layout."""
    wf, wv = book.f[sheet], book.v[sheet]
    lines, total = [], None
    A = col_letter(amount_col)
    std = (label_col, amount_col) == (2, 3)
    for r in range(1, wf.max_row + 1):
        lab = str(wv.cell(r, label_col).value or "").strip()
        cf = wf[f"{A}{r}"].value
        if cf is None:
            continue
        line = {"row": r, "label": lab[:90], "ref": ref(sheet, A, r), "formula": cf if isinstance(cf, str) else None,
                "value": str(D(wv[f"{A}{r}"].value)), "old": str(D(wv[f"F{r}"].value)) if std and wv[f"F{r}"].value is not None else None,
                "diff_formula": wf[f"G{r}"].value if std and isinstance(wf[f"G{r}"].value, str) else None}
        if total is None and lab.lower().startswith("total civil cost:"):
            total = line
        lines.append(line)
    return {"sheet": sheet, "lines": lines, "total": total}


# ---------- checks ----------

def _res(cid, state, message, formula, inputs, computed=None, severity=None):
    return {"check": cid, "state": state, "message": message, "formula": formula,
            "inputs": inputs, "computed": computed, "severity": severity}


def check_lengths(rows, design_m: Decimal | None, pdf_rows: list[dict] | None, coverage: tuple | None):
    out = []
    s = sum((D(r["to_m"]) - D(r["from_m"]) for r in rows), Decimal(0))
    ins = [{"ref": f"{rows[0]['ref']}:…{rows[-1]['ref'].split('!')[1]}" if rows else "", "value": f"{len(rows)} rows"}]
    if design_m is None:
        out.append(_res("BOQ-L1", "Not evaluated", "design length unknown", "Σ(To−From) vs design length", ins, str(s)))
    else:
        short = design_m - s
        st = "Passed" if short == 0 else "Failed"
        out.append(_res("BOQ-L1", st, f"workbook TCS covers {s} m of {design_m} m (short {short} m)",
                        "Σ(To−From) − DesignLength", ins + [{"ref": "project.design_length", "value": str(design_m)}],
                        {"sum_m": str(s), "design_m": str(design_m), "short_m": str(short)}, "Critical" if st == "Failed" else None))
    if pdf_rows is not None:
        ps = sum((D(p["to_m"]) - D(p["from_m"]) for p in pdf_rows), Decimal(0))
        key = {(D(p["from_m"]), D(p["to_m"])) for p in pdf_rows}
        unmatched = [r for r in rows if (D(r["from_m"]), D(r["to_m"])) not in key]
        st = "Passed" if not unmatched and len(rows) == len(pdf_rows) else "Failed"
        out.append(_res("BOQ-L2", st, f"workbook {len(rows)} rows (Σ {s} m) vs PDF TCS {len(pdf_rows)} rows (Σ {ps} m); {len(unmatched)} workbook rows have no identical PDF row",
                        "row-by-row (From, To) match", [{"ref": "tcs.row facts", "value": f"{len(pdf_rows)} rows"}] + ins,
                        {"wb_rows": len(rows), "pdf_rows": len(pdf_rows), "wb_sum_m": str(s), "pdf_sum_m": str(ps),
                         "unmatched": [r["ref"] for r in unmatched[:50]]}, "Critical" if st == "Failed" else None))
    if coverage:
        lo, hi = D(coverage[0]), D(coverage[1])
        gaps = []
        cur = lo
        for r in sorted(rows, key=lambda x: D(x["from_m"])):
            f, t = D(r["from_m"]), D(r["to_m"])
            if f > cur:
                gaps.append({"from_m": str(cur), "to_m": str(f), "length_m": str(f - cur)})
            elif f < cur:
                gaps.append({"overlap_at": str(f), "ref": r["ref"]})
            cur = max(cur, t)
        if cur < hi:
            gaps.append({"from_m": str(cur), "to_m": str(hi), "length_m": str(hi - cur)})
        out.append(_res("BOQ-L3", "Passed" if not gaps else "Failed",
                        f"{len(gaps)} gap(s)/overlap(s) against project extent {lo}–{hi} m" if gaps else "continuous over the project extent",
                        "walk rows in From order against [start, end]", ins + [{"ref": "project.chainage_start/end", "value": f"{lo}–{hi}"}],
                        {"gaps": gaps}, "Critical" if gaps else None))
    return out


def tcs_dependents(book: Book, sheet="TCS Schedule") -> dict[str, int]:
    deps = {}
    needle = f"'{sheet}'!"
    for name in book.sheets:
        if name == sheet:
            continue
        n = 0
        for row in book.f[name].iter_rows():
            for c in row:
                if isinstance(c.value, str) and needle in c.value:
                    n += 1
        if n:
            deps[name] = n
    return dict(sorted(deps.items(), key=lambda kv: -kv[1]))


def check_arith(abs_sheets: list[dict]):
    out, item_res = [], []
    for s in abs_sheets:
        for it in s["items"]:
            q, r, a = D(it["qty"]), D(it["rate"]), D(it["amount"])
            if it["ref_error"]:
                st, comp = "Failed", None
                msg = "#REF! in quantity, rate or amount"
            elif q is None or r is None or a is None:
                st, comp, msg = "Not evaluated", None, "lump sum or missing quantity/rate"
            else:
                comp = q * r
                d = a - comp
                st = "Passed" if abs(d) <= TOL_ARITH else "Failed"
                msg = f"qty×rate = {comp.quantize(Decimal('0.01'))}, amount {a}, Δ {d.quantize(Decimal('0.01'))}"
            if not it["amount_is_formula"] and a is not None:
                msg += "; amount is a typed value, not a formula"
            item_res.append({**it, "state": st, "recomputed": None if comp is None else str(comp.quantize(Decimal("0.01"))), "message": msg})
    ev = [i for i in item_res if i["state"] != "Not evaluated"]
    bad = [i for i in ev if i["state"] == "Failed"]
    out.append(_res("BOQ-A1", "Passed" if not bad else "Failed", f"{len(ev) - len(bad)}/{len(ev)} priced items: Quantity × Rate = Amount (±₹{TOL_ARITH})",
                    "Amount − Quantity × Rate", [{"ref": "Abs-* sheets", "value": f"{len(abs_sheets)} sheets"}],
                    {"evaluated": len(ev), "failed": [i["amount_ref"] for i in bad][:50],
                     "not_evaluated": len(item_res) - len(ev)}, "Major" if bad else None))
    # A2: each sheet's first SUM total vs Σ item amounts
    sheet_rows = []
    for s in abs_sheets:
        amts = [D(i["amount"]) for i in s["items"] if D(i["amount"]) is not None]
        tot = next((t for t in s["totals"] if t["formula"] and "SUM" in str(t["formula"]).upper()), None)
        say = next((t for t in s["totals"] if t["formula"] and "ROUND" in str(t["formula"]).upper()), None)
        if not tot or D(tot["value"]) is None:
            sheet_rows.append({"sheet": s["sheet"], "state": "Not evaluated", "items": len(s["items"]), "message": "no SUM total row found"})
            continue
        sm = sum(amts, Decimal(0))
        d = D(tot["value"]) - sm
        sheet_rows.append({"sheet": s["sheet"], "state": "Passed" if abs(d) <= TOL_ARITH else "Review required", "items": len(s["items"]),
                           "sum_items": str(sm.quantize(Decimal("0.01"))), "total_ref": tot["ref"], "total": tot["value"],
                           "delta": str(d.quantize(Decimal("0.01"))), "say_ref": say["ref"] if say else None, "say": say["value"] if say else None,
                           "message": "total equals Σ items" if abs(d) <= TOL_ARITH else "total ≠ Σ item amounts (LS or add-on rows between items and total?)"})
    nb = [x for x in sheet_rows if x["state"] == "Review required"]
    out.append(_res("BOQ-A2", "Passed" if not nb else "Review required",
                    f"{len([x for x in sheet_rows if x['state'] == 'Passed'])}/{len([x for x in sheet_rows if x['state'] != 'Not evaluated'])} sheet totals equal Σ item amounts",
                    "SheetTotal − Σ Amount(items)", [{"ref": x.get("total_ref", x["sheet"]), "value": x.get("total")} for x in sheet_rows if x.get("total_ref")][:20],
                    {"sheets": sheet_rows}, "Minor" if nb else None))
    return out, item_res, sheet_rows


def check_recap(book: Book, rc: dict):
    out, flags = [], []
    lines, total = rc["lines"], rc["total"]
    if total:
        body = [l for l in lines if l["row"] < total["row"] and l["row"] >= 4]
        s = sum((D(l["value"]) for l in body if D(l["value"]) is not None), Decimal(0))
        d = D(total["value"]) - s
        out.append(_res("BOQ-A4", "Passed" if abs(d) <= TOL_ARITH else "Failed",
                        f"Σ {len(body)} sub-estimates = {s.quantize(Decimal('0.01'))}; Total Civil Cost {total['value']}; Δ {d.quantize(Decimal('0.01'))}",
                        "TotalCivilCost − Σ SubEstimates", [{"ref": total["ref"], "value": total["value"]}] + [{"ref": l["ref"], "value": l["value"]} for l in body],
                        {"sum": str(s), "delta": str(d)}, "Major" if abs(d) > TOL_ARITH else None))
    # A3: line refs resolve to a cached value
    broken = [l for l in lines if l["formula"] and "#REF!" in l["formula"]]
    out.append(_res("BOQ-A3", "Passed" if not broken else "Failed", f"{len(broken)} RECAP line(s) with #REF!" if broken else "every RECAP line resolves",
                    "each line's reference resolves", [{"ref": l["ref"], "value": l["formula"]} for l in broken] or [{"ref": rc["sheet"], "value": f"{len(lines)} lines"}],
                    None, "Major" if broken else None))
    # A5: percentage add-ons recomputed from their own formula
    a5 = []
    for l in lines:
        m = PCT_RE.match((l["formula"] or "").replace(" ", ""))
        if not m:
            continue
        base_ref = ref(rc["sheet"], m.group(1), int(m.group(2)))
        base = D(book.value(rc["sheet"], f"{m.group(1)}{m.group(2)}"))
        pct = D(m.group(3))
        comp = base * pct / 100 if base is not None else None
        ok = comp is not None and abs(D(l["value"]) - comp) <= TOL_ARITH
        a5.append({"ref": l["ref"], "label": l["label"], "formula": l["formula"], "base_ref": base_ref, "base": str(base),
                   "pct": str(pct), "recomputed": None if comp is None else str(comp.quantize(Decimal("0.01"))), "value": l["value"], "ok": ok})
    out.append(_res("BOQ-A5", "Passed" if all(x["ok"] for x in a5) else "Failed", f"{sum(x['ok'] for x in a5)}/{len(a5)} percentage add-ons recompute from their base",
                    "Base × pct ÷ 100", [{"ref": x["ref"], "value": x["value"]} for x in a5], {"addons": a5}, None))
    # A6: Diff column must be C−F on the same row
    odd = []
    for l in lines:
        g = (l["diff_formula"] or "").replace("+", "").replace(" ", "")
        if not g.startswith("="):
            continue
        if g and g != f"=C{l['row']}-F{l['row']}":
            odd.append({"ref": ref(rc["sheet"], "G", l["row"]), "formula": l["diff_formula"]})
    out.append(_res("BOQ-A6", "Passed" if not odd else "Review required", f"{len(odd)} Diff cell(s) not of the form C−F" if odd else "every Diff cell is C−F",
                    "Diff = Amount − OldAmount", [{"ref": x["ref"], "value": x["formula"]} for x in odd], {"cells": odd}, "Minor" if odd else None))
    # Flags: typed constants and ROUNDUP digits
    for l in lines:
        fm = l["formula"] or ""
        if CONST_RE.match(fm.replace(" ", "")):
            flags.append({"ref": l["ref"], "label": l["label"], "formula": fm, "flag": "typed constant (no source reference)"})
        m = ROUNDUP_RE.search(fm)
        if m and D(m.group(1)) is not None and D(m.group(1)) != D(m.group(1)).to_integral_value():
            flags.append({"ref": l["ref"], "label": l["label"], "formula": fm, "flag": f"ROUNDUP digits {m.group(1)} is truncated to {int(D(m.group(1)))}"})
    out.append(_res("BOQ-A7", "Passed" if not flags else "Review required", f"{len(flags)} RECAP formula(s) to confirm" if flags else "no typed constants or odd ROUNDUP",
                    "formula form", [{"ref": x["ref"], "value": x["formula"]} for x in flags], {"flags": flags}, "Advisory" if flags else None))
    return out


def run(path: str, *, design_m=None, pdf_rows=None, coverage=None, recap_sheet="RECAP (EPC)", llm=None) -> dict:
    book = open_book(path)
    abs_names = [s for s in book.sheets if ABS_RE.match(s)]
    abs_sheets = [abs_sheet(book, s) for s in abs_names]
    located = locate_sheets(book, llm, recap_sheet)
    lt, lr = located["tcs"], located["recap"]
    tcs_sheet = lt.get("sheet") or "TCS Schedule"
    rows = tcs_rows(book, tcs_sheet, lt.get("cols"))
    checks = check_lengths(rows, D(design_m) if design_m is not None else None, pdf_rows, coverage)
    deps = tcs_dependents(book, tcs_sheet)
    checks.append(_res("BOQ-L4", "Review required" if deps else "Passed",
                       f"{len(deps)} sheets take values from '{tcs_sheet}' ({sum(deps.values())} formula references)",
                       f"count formulas referencing '{tcs_sheet}'!", [{"ref": k, "value": v} for k, v in deps.items()], {"dependents": deps},
                       "Major" if deps else None))
    a, items, sheet_rows = check_arith(abs_sheets)
    checks += a
    rc = (recap(book, lr["sheet"], lr["cols"]["label"], lr["cols"]["amount"]) if lr.get("cols") else
          recap(book, lr["sheet"]) if lr.get("sheet") else None)
    if rc:
        checks += check_recap(book, rc)
    return {"spec": "14", "engine": "python-decimal", "workbook": {"path": Path(path).name, "sha256": book.sha256, "sheets": len(book.sheets),
            "abs_sheets": abs_names}, "located": located, "tcs": rows, "items": items, "sheet_totals": sheet_rows, "recap": rc, "checks": checks}


def store_dir() -> Path:
    d = Path(os.environ.get("HYPERION_BOQ_DIR") or Path.home() / ".saarthi" / "boq")
    d.mkdir(parents=True, exist_ok=True)
    return d


def save(project: str, snap: dict) -> Path:
    p = store_dir() / f"{re.sub(r'[^A-Za-z0-9_.-]', '_', project)}.json"
    p.write_text(json.dumps(snap, default=str))
    return p


def load(project: str) -> dict | None:
    p = store_dir() / f"{re.sub(r'[^A-Za-z0-9_.-]', '_', project)}.json"
    return json.loads(p.read_text()) if p.exists() else None


def build_checks_xlsx(snap: dict, out: str) -> str:
    """The checks workbook: cited input values plus a live formula for every computed number.
    DSH office-kit recalculates it (engine 2); ``read_engine2`` reads the results back for comparison."""
    from openpyxl import Workbook
    wb = Workbook()
    ws = wb.active
    ws.title = "README"
    ws.append(["Saarthi BOQ check", snap["workbook"]["path"], "sha256", snap["workbook"]["sha256"]])
    ws.append(["Every computed cell is a formula over the cited input cells; values in columns marked 'input' are copied from the consultant workbook with their ref."])
    li = wb.create_sheet("Lengths")
    li.append(["ref", "From (input)", "To (input)", "Length =To-From"])
    for t in snap["tcs"]:
        r = li.max_row + 1
        li.append([t["ref"], float(t["from_m"]), float(t["to_m"]), f"=C{r}-B{r}"])
    n = li.max_row
    li["F1"], li["G1"] = "Sum length", f"=SUM(D2:D{max(n, 2)})"
    it = wb.create_sheet("Items")
    it.append(["amount_ref", "Qty (input)", "Rate (input)", "Amount (input)", "Recomputed =Qty*Rate", "Delta =Amount-Recomputed", "sheet"])
    for i in snap["items"]:
        if i["state"] == "Not evaluated" or i["ref_error"]:
            continue
        r = it.max_row + 1
        it.append([i["amount_ref"], float(i["qty"]), float(i["rate"]), float(i["amount"]), f"=B{r}*C{r}", f"=D{r}-E{r}", i["sheet"]])
    m = it.max_row
    st = wb.create_sheet("SheetTotals")
    st.append(["sheet", "total_ref", "Total (input)", "Sum items =SUMIFS", "Delta"])
    for t in snap["sheet_totals"]:
        if not t.get("total_ref"):
            continue
        r = st.max_row + 1
        st.append([t["sheet"], t["total_ref"], float(t["total"]),
                   f'=SUMIFS(Items!D$2:D${max(m, 2)},Items!G$2:G${max(m, 2)},A{r})', f"=C{r}-D{r}"])
    rc = wb.create_sheet("Recap")
    if snap.get("recap") and snap["recap"]["total"]:
        tot = snap["recap"]["total"]
        body = [l for l in snap["recap"]["lines"] if 4 <= l["row"] < tot["row"] and D(l["value"]) is not None]
        rc.append(["ref", "Value (input)"])
        for l in body:
            rc.append([l["ref"], float(D(l["value"]))])
        k = rc.max_row
        rc["D1"], rc["E1"] = "Sum sub-estimates", f"=SUM(B2:B{k})"
        rc["D2"], rc["E2"] = "Total Civil Cost (input)", float(D(tot["value"]))
        rc["D3"], rc["E3"] = "Delta", "=E2-E1"
    wb.save(out)
    return out


def read_engine2(snap: dict, recalculated: str) -> dict:
    """Compare engine 1 (Python Decimal) with engine 2 (LibreOffice via DSH office-kit) on every computed number."""
    from openpyxl import load_workbook
    v = load_workbook(recalculated, data_only=True)
    mism, n = [], 0
    ws = v["Items"]
    py = {i["amount_ref"]: D(i["recomputed"]) for i in snap["items"] if i.get("recomputed")}
    for row in ws.iter_rows(min_row=2, values_only=True):
        if not row[0]:
            continue
        n += 1
        lo = D(row[4])
        if lo is None or py.get(row[0]) is None or abs(lo - py[row[0]]) > Decimal("0.01"):
            mism.append({"ref": row[0], "python": str(py.get(row[0])), "libreoffice": str(lo)})
    s = D(v["Lengths"]["G1"].value)
    n += 1
    py_sum = sum((D(t["to_m"]) - D(t["from_m"]) for t in snap["tcs"]), Decimal(0))
    if s is None or s != py_sum:
        mism.append({"ref": "Σ TCS length", "python": str(py_sum), "libreoffice": str(s)})
    for row in v["SheetTotals"].iter_rows(min_row=2, values_only=True):
        if not row[0]:
            continue
        n += 1
        t = next(x for x in snap["sheet_totals"] if x["sheet"] == row[0])
        if D(row[3]) is None or abs(D(row[3]) - D(t["sum_items"])) > Decimal("0.01"):
            mism.append({"ref": f"Σ items {row[0]}", "python": t["sum_items"], "libreoffice": str(row[3])})
    if snap.get("recap") and snap["recap"]["total"]:
        n += 1
        a4 = next(c for c in snap["checks"] if c["check"] == "BOQ-A4")
        lo = D(v["Recap"]["E1"].value)
        if lo is None or abs(lo - D(a4["computed"]["sum"])) > Decimal("0.01"):
            mism.append({"ref": "Σ sub-estimates", "python": a4["computed"]["sum"], "libreoffice": str(lo)})
    return {"engine": "dsh-office-kit (LibreOffice)", "numbers_compared": n, "mismatch_count": len(mism), "mismatches": mism[:50], "agree": not mism}


PROVISIONAL = "Second check not run — provisional"


def _engine2_check(cid: str) -> bool:
    """Checks whose numbers engine 2 recomputes: item / sheet / RECAP arithmetic (BOQ-A*) and the TCS length sum (BOQ-L1)."""
    return cid.startswith("BOQ-A") or cid == "BOQ-L1"


def apply_engine2(snap: dict) -> dict:
    """R2 (owner 13 Dec 2026): a Passed/Failed is final only when both engines ran and agree.
    Engine 2 missing or failed -> PROVISIONAL; engines disagree -> Review required [ENGINE_MISMATCH].
    The Python outcome is kept in ``computed.deterministic_outcome``. Idempotent."""
    e2 = snap.get("engine2") or {}
    agree = e2.get("agree")
    if agree is True:
        return snap
    for c in snap.get("checks", []):
        if c["state"] not in ("Passed", "Failed") or not _engine2_check(c["check"]):
            continue
        c["computed"] = {**(c["computed"] or {}), "deterministic_outcome": c["state"]}
        if agree is False:
            c["state"], c["message"] = "Review required", c["message"] + " [ENGINE_MISMATCH]"
        else:
            c["state"], c["message"] = PROVISIONAL, c["message"] + " [SECOND_CHECK_NOT_RUN]"
    return snap


# ---------- G2: cell evidence (office-kit render of a Sheet!range) ----------

CELL_REF_RE = re.compile(r"^(?:'((?:[^']|'')+)'|([A-Za-z0-9_.\- ()]+))!\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?$")


def col_index(letters: str) -> int:
    n = 0
    for ch in letters:
        n = n * 26 + ord(ch) - 64
    return n


def cell_window(ref: str, *, rows: int = 4, min_cols: int = 8, max_rows: int = 60) -> dict:
    """``'Sheet'!G12`` -> the cited cell plus the range rendered around it (rows above/below, columns A..H at least)."""
    m = CELL_REF_RE.match(ref.strip())
    if not m:
        raise ValueError(f"not a Sheet!Cell reference: {ref}")
    sheet = (m.group(1) or m.group(2)).replace("''", "'")
    c1, r1 = m.group(3), int(m.group(4))
    c2, r2 = (m.group(5), int(m.group(6))) if m.group(5) else (c1, r1)
    if col_index(c2) < col_index(c1) or r2 < r1 or r2 - r1 >= max_rows:
        raise ValueError(f"range not allowed: {ref}")
    last = col_letter(max(col_index(c2), min_cols))
    cited = f"{c1}{r1}" if (c1, r1) == (c2, r2) else f"{c1}{r1}:{c2}{r2}"
    return {"sheet": sheet, "cited": cited, "range": f"A{max(1, r1 - rows)}:{last}{r2 + rows}"}


def render_copy(src: str, out: str) -> str:
    """Copy of the workbook for display only: hidden sheets made visible, page-break preview off, formulas dropped.

    libreoffice-kit 0.2.3 renders the active sheet when ``--sheet`` names a hidden one (R4: TCS Schedule, Abs-Toll),
    page-break preview paints a "Page N" watermark, and LibreOffice recomputes formulas on load (R4 Abs-Toll shows
    #NAME? where the saved file holds numbers). Removing the ``<f>`` elements leaves each cell's saved ``<v>`` value, so
    the picture shows exactly what the consultant's file holds; every other part of the file is byte-identical.
    """
    import zipfile
    hidden = re.compile(rb'\sstate="(?:hidden|veryHidden)"')
    view = re.compile(rb'\sview="pageBreakPreview"')
    formula = re.compile(rb'<f(?:\s[^>]*)?/>|<f(?:\s[^>]*)?>.*?</f>', re.S)
    tmp = out + ".part"
    with zipfile.ZipFile(src) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
        for info in zin.infolist():
            data = zin.read(info.filename)
            if info.filename == "xl/workbook.xml":
                data = hidden.sub(b"", data)
            elif info.filename.startswith("xl/worksheets/sheet") and info.filename.endswith(".xml"):
                # A saved error (t="e") without its formula reads as #NAME? in LibreOffice: keep its text (#REF!) instead.
                data = formula.sub(b"", view.sub(b"", data)).replace(b' t="e"', b' t="str"')
            zout.writestr(info, data)
    os.replace(tmp, out)
    return out


def outline_px(range_rect: dict, cell_rect: dict, width_px: int) -> dict:
    """Cited cell's box inside the range image, in image pixels (manifest rectangles share sheet coordinates)."""
    k = width_px / range_rect["width"]
    return {k2: round(v * k, 1) for k2, v in (("x", cell_rect["x"] - range_rect["x"]), ("y", cell_rect["y"] - range_rect["y"]),
                                               ("width", cell_rect["width"]), ("height", cell_rect["height"]))}
