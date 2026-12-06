"""M6: reconciliation engine (design doc section 6.6).

Each candidate fact from an engine is matched to text-layer tokens by value
(``textlayer.find_tokens``). It then gets one status:

* ``verified``: a visible text-layer token carries the same value. Auto-accept.
* ``ocr_sourced``: no usable text layer for it (junk layer, image-only page,
  or the value sits in an image-only region seen by OCR). It is auto-accepted
  only when ``corroborated`` (a second engine or the region OCR gives the
  same value). Otherwise it goes to human review.
* ``conflict``: the text layer is usable but does not carry the engine's
  value, or the only carrier is hidden text. Human review, with the
  text-layer evidence shown first.
* ``unextracted``: neither the primary nor the fallback engine gave a value.
  Human review.

Limitation (Phase A): engine outputs carry no bounding boxes yet, so matching
is by value on the page, not by bbox overlap. A value printed elsewhere on the
same page can therefore verify a value placed in the wrong cell. Bbox overlap
comes with the Phase B providers (Xiaomi region crops).
"""
from __future__ import annotations

from dataclasses import asdict, dataclass, field

from .normalize import same_value
from .textlayer import PageLayer, find_tokens

AUTO_STATUSES = ("verified",)


@dataclass
class FactResult:
    fact_id: str
    value: str | None
    engine: str | None
    status: str
    reason: str
    corroborated: bool = False
    evidence: list[dict] = field(default_factory=list)

    @property
    def auto_accepted(self) -> bool:
        return self.status == "verified" or (self.status == "ocr_sourced" and self.corroborated)

    def to_dict(self) -> dict:
        d = asdict(self)
        d["auto_accepted"] = self.auto_accepted
        return d


def _in_ocr_regions(layer: PageLayer, value: str) -> bool:
    from .normalize import norm_text

    want = norm_text(value).replace(" ", "")
    for r in layer.health.get("image_only_regions", []):
        got = norm_text(r["text_ocr"]).replace(" ", "")
        if want and (want == got or (len(want) >= 3 and want in got)):
            return True
    return False


def reconcile_fact(fact_id: str, layer: PageLayer, primary: tuple[str, str | None],
                   fallback: tuple[str, str | None] | None = None) -> FactResult:
    p_eng, p_val = primary
    f_eng, f_val = fallback if fallback else (None, None)
    if p_val is None and f_val is None:
        return FactResult(fact_id, None, None, "unextracted", "no engine output for this fact")
    eng, val = (p_eng, p_val) if p_val is not None else (f_eng, f_val)
    other = f_val if eng == p_eng else None
    note = "" if eng == p_eng else "primary missing; fallback value used. "

    usable = bool(layer.health.get("text_layer_usable", True))
    vis = find_tokens(layer, val, include=("visible",))
    hid = find_tokens(layer, val, include=("hidden",))
    ev = [{"text": t.text, "bbox": [round(v, 5) for v in t.bbox], "status": t.status} for t in (vis + hid)[:3]]

    if usable and vis:
        return FactResult(fact_id, val, eng, "verified", note + "value present in visible text layer",
                          True, ev)
    if hid and not vis:
        return FactResult(fact_id, val, eng, "conflict", note + "only carrier is hidden text", False, ev)
    corroborated = other is not None and same_value(other, val)
    if not usable:
        why = "text layer unusable (junk or image-only)"
        if vis:
            corroborated = True
            why += "; a visible text-layer token agrees"
        elif corroborated:
            why += "; fallback engine agrees"
        return FactResult(fact_id, val, eng, "ocr_sourced", note + why, corroborated, ev)
    if _in_ocr_regions(layer, val):
        return FactResult(fact_id, val, eng, "ocr_sourced", note + "value in an image-only region (region OCR agrees)",
                          True, ev)
    return FactResult(fact_id, val, eng, "conflict", note + "value not found in a usable text layer",
                      corroborated, ev)
