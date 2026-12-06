"""Value normalisation shared by reconciliation and validators."""
from __future__ import annotations

import re
import unicodedata

_MINUS = {"\u2212": "-", "\u2013": "-", "\u2014": "-", "\u2010": "-", "\u2011": "-"}
_CHAINAGE = re.compile(r"^(\d{1,3})\s*\+\s*(\d{1,3})$")


def norm_text(s: str | None) -> str:
    """Case/space/dash-insensitive form used to compare strings. Keeps digits exact."""
    if s is None:
        return ""
    s = unicodedata.normalize("NFKC", str(s))
    for k, v in _MINUS.items():
        s = s.replace(k, v)
    s = s.replace("\u00d7", "x")
    # superscript forms: 10^-04, 10^{-04}, 10^{\wedge}-04, 10-04 all compare equal
    s = re.sub(r"\^\s*\{?\s*(\\wedge\s*)?", "^", s)
    s = s.replace("}", "")
    s = re.sub(r"\s+", " ", s).strip().lower()
    return s


def norm_number(s: str | None) -> str | None:
    """Exact numeric form: keeps decimals as printed (0.017 != 0.17; 2.50 == 2.50)."""
    if s is None:
        return None
    t = norm_text(s).replace(",", "")
    t = t.rstrip("%").strip()
    m = _CHAINAGE.match(t)
    if m:
        return f"{int(m.group(1))}+{int(m.group(2)):03d}"
    if re.fullmatch(r"-?\d+(\.\d+)?(e-?\d+)?", t):
        return t
    return None


def chainage_to_m(s: str) -> int | None:
    m = _CHAINAGE.match(norm_text(s))
    if not m:
        return None
    return int(m.group(1)) * 1000 + int(m.group(2))


def to_float(s) -> float | None:
    if s is None:
        return None
    t = norm_text(str(s)).replace(",", "").rstrip("%")
    try:
        return float(t)
    except ValueError:
        return None


def same_value(a: str | None, b: str | None) -> bool:
    if a is None or b is None:
        return False
    na, nb = norm_number(a), norm_number(b)
    if na is not None or nb is not None:
        return na == nb
    return norm_text(a).replace(" ", "") == norm_text(b).replace(" ", "")
