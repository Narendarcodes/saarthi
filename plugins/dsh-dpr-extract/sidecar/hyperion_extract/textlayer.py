"""M1: text and coordinate layer with text-layer health checks.

Two loaders produce the same token store:

* ``load_pdf_page``: an original DPR PDF page through PyMuPDF. It gives words
  with font, size, colour, flags and text-render mode, plus a 300 dpi render.
* ``load_baseline_page``: a page that was already extracted, stored as
  ``native_words.json`` / ``native_text.txt`` / ``meta.json``, with optional
  ``rapidocr.json``, plus its page render (PNG). The NH-753B review kit ships (Phase A replay data only: the stored rapidocr.json of the historical review kit is read as region OCR evidence; RapidOCR is not a live engine in rev 5.)
  in this form because the original PDFs were not available to the agent.

Coordinates: each token's ``bbox`` is normalised (0..1) in render space, where
y grows downwards and the page rotation has already been applied. So
``bbox * (render width, render height)`` gives pixels in the page PNG.

Health checks (design doc section 6.1):

* ``junk_layer``: more than 50% of non-empty text lines are a single
  character, with at least 200 lines (TD_p014).
* ``hidden_text``: a token large enough to be seen on the render that has no
  ink under it, or (PDF path) has text render mode 3 (invisible), zero
  opacity, white fill on a light background, or a bbox off the page (PV_p033).
* ``microtext``: tokens whose render box is under 1 px in either axis. They
  are invisible by size, kept out of evidence, and reported apart from
  hidden_text because CAD exports produce them in bulk.
* ``superscript_loss``: exponents flattened into the baseline ("10-04",
  "]3.89"). They are re-joined as ``^`` (10^-04) in ``tokens[].norm``.
* ``image_only``: no usable text on the page, or (PDF path) images covering
  at least 60% of the page with fewer than 20 words. Region level: OCR text
  lines with no overlapping text-layer token are listed as
  ``image_only_regions``.
"""
from __future__ import annotations

import json
import re
from dataclasses import asdict, dataclass, field
from pathlib import Path

import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None

JUNK_SINGLE_CHAR_SHARE = 0.5
JUNK_MIN_LINES = 200
HIDDEN_MIN_PX = 6          # token must be at least this tall and wide on the render
HIDDEN_MAX_INK = 0.01      # ink share under a visible-size token below this means hidden
INK_LEVEL = 235            # grey level below which a pixel counts as ink
MICRO_MAX_PX = 1.0
IMAGE_ONLY_MIN_CHARS = 5
IMAGE_COVER_SHARE = 0.6
OCR_MIN_SCORE = 0.8

_SUP_TEN = re.compile(r"^(10)(-?\d{1,2})$")           # 10-04 -> 10^-04
_SUP_BRACKET = re.compile(r"^(.*\])(\d+(?:\.\d+)?)$")  # [1/Et]3.89 -> [1/Et]^3.89


@dataclass
class Token:
    text: str
    bbox: list[float]                 # normalised render space x0,y0,x1,y1
    font: str | None = None
    size: float | None = None
    color: int | None = None
    flags: int | None = None
    render_mode: int | None = None
    opacity: float | None = None
    line_key: str | None = None
    norm: str | None = None           # text after superscript re-join
    status: str = "visible"           # visible | hidden | micro
    rejoined: bool = False            # PDF path: a raised small glyph run was re-joined with ^


@dataclass
class PageLayer:
    page_id: str
    width_px: int
    height_px: int
    dpi: float
    rotation: int
    tokens: list[Token]
    text: str
    health: dict = field(default_factory=dict)

    def to_jsonl(self) -> str:
        return "\n".join(json.dumps({"page_id": self.page_id, **asdict(t)}, ensure_ascii=False)
                         for t in self.tokens)

    def visible_tokens(self) -> list[Token]:
        return [t for t in self.tokens if t.status == "visible"]


# ---------------------------------------------------------------- loaders

def load_baseline_page(page_dir: str | Path, render_png: str | Path, page_id: str | None = None,
                       dpi: float | None = None) -> tuple[PageLayer, np.ndarray, list[dict]]:
    page_dir = Path(page_dir)
    words = json.loads((page_dir / "native_words.json").read_text(encoding="utf-8"))
    text = (page_dir / "native_text.txt").read_text(encoding="utf-8", errors="replace")
    meta = {}
    if (page_dir / "meta.json").exists():
        meta = json.loads((page_dir / "meta.json").read_text(encoding="utf-8"))
    img = np.asarray(Image.open(render_png).convert("L"))
    h, w = img.shape
    toks = [Token(text=x["text"], bbox=[float(v) for v in x["bbox"]],
                  line_key=f'{x.get("block")}:{x.get("line")}') for x in words]
    ocr = []
    if (page_dir / "rapidocr.json").exists():
        r = json.loads((page_dir / "rapidocr.json").read_text(encoding="utf-8"))
        for ln in r.get("lines", []):
            q = np.array(ln["quad_norm"])
            ocr.append({"text": ln["text"], "score": ln.get("score", 0.0),
                        "bbox": [float(q[:, 0].min()), float(q[:, 1].min()),
                                 float(q[:, 0].max()), float(q[:, 1].max())]})
    layer = PageLayer(page_id or page_dir.name, w, h, dpi or 0.0,
                      int(meta.get("page_rotation", 0)), toks, text)
    return layer, img, ocr


def load_pdf_page(pdf_path: str | Path, page_index: int, dpi: int = 300,
                  page_id: str | None = None) -> tuple[PageLayer, np.ndarray, list[dict], float]:
    """Returns (layer, render as grey array, ocr lines (empty), image cover share)."""
    import pymupdf

    doc = pymupdf.open(str(pdf_path))
    page = doc[page_index]
    rot = page.rotation_matrix
    pr = page.rect  # rotated (render) rect
    pw, ph = pr.width, pr.height

    def norm_rect(r) -> list[float]:
        rr = pymupdf.Rect(r) * rot
        return [rr.x0 / pw, rr.y0 / ph, rr.x1 / pw, rr.y1 / ph]

    # render-mode / opacity per glyph run from the text trace
    trace_rects = []
    try:
        for tr in page.get_texttrace():
            trace_rects.append((pymupdf.Rect(tr["bbox"]), tr.get("type", 0),
                                tr.get("opacity", 1.0), tr.get("color")))
    except Exception:  # older PyMuPDF
        trace_rects = []

    toks: list[Token] = []
    raw = page.get_text("rawdict", flags=0)
    for b in raw.get("blocks", []):
        for li, line in enumerate(b.get("lines", [])):
            for span in line.get("spans", []):
                word_chars: list[dict] = []
                for ch in span.get("chars", []) + [{"c": " ", "bbox": None}]:
                    if ch["c"].isspace():
                        if word_chars:
                            x0 = min(c["bbox"][0] for c in word_chars)
                            y0 = min(c["bbox"][1] for c in word_chars)
                            x1 = max(c["bbox"][2] for c in word_chars)
                            y1 = max(c["bbox"][3] for c in word_chars)
                            r = pymupdf.Rect(x0, y0, x1, y1)
                            mode, opac = 0, 1.0
                            for tr_r, t_type, t_op, _ in trace_rects:
                                if tr_r.intersects(r):
                                    mode, opac = t_type, t_op
                                    break
                            joined = _sup_join_chars(word_chars, span["size"])
                            plain = "".join(c["c"] for c in word_chars)
                            toks.append(Token(
                                text=joined, rejoined=joined != plain,
                                bbox=norm_rect(r), font=span.get("font"), size=span.get("size"),
                                color=span.get("color"), flags=span.get("flags"),
                                render_mode=mode, opacity=opac, line_key=f'{b.get("number")}:{li}'))
                            word_chars = []
                    else:
                        word_chars.append(ch)
    toks = _merge_raised_tokens(toks)
    text = page.get_text("text")
    img_area = 0.0
    for info in page.get_image_info():
        r = pymupdf.Rect(info["bbox"]) & page.rect
        img_area += max(0.0, r.width * r.height)
    cover = min(1.0, img_area / max(1.0, page.rect.width * page.rect.height))
    pix = page.get_pixmap(dpi=dpi, colorspace=pymupdf.csGRAY)
    img = np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width)
    layer = PageLayer(page_id or f"{Path(pdf_path).stem}_p{page_index + 1:03d}",
                      pix.width, pix.height, float(dpi), int(page.rotation), toks, text)
    doc.close()
    return layer, img, [], cover


def _merge_raised_tokens(toks: list[Token]) -> list[Token]:
    """PDF path: a smaller, raised token right after a base token on the same line is its exponent.

    "10" + "-04" (separate spans) becomes "10^-04"; "[1/Et]" + "3.89" becomes "[1/Et]^3.89".
    """
    out: list[Token] = []
    for t in toks:
        prev = out[-1] if out else None
        if prev is not None and prev.size and t.size and t.line_key == prev.line_key:
            ph = prev.bbox[3] - prev.bbox[1]
            gap = t.bbox[0] - prev.bbox[2]
            raised = t.bbox[3] < prev.bbox[3] - 0.15 * ph
            exponent_like = bool(re.fullmatch(r"[-+\u2212]?\d+(\.\d+)?", t.text))
            if t.size < 0.85 * prev.size and raised and exponent_like and -0.002 <= gap <= 0.01:
                prev.text = f"{prev.text}^{t.text}"
                prev.bbox = [min(prev.bbox[0], t.bbox[0]), min(prev.bbox[1], t.bbox[1]),
                             max(prev.bbox[2], t.bbox[2]), max(prev.bbox[3], t.bbox[3])]
                prev.rejoined = True
                continue
        out.append(t)
    return out


def _sup_join_chars(chars: list[dict], span_size: float) -> str:
    """PDF path: glyphs that are smaller and raised against the word's first glyph get '^'."""
    if len(chars) < 2:
        return "".join(c["c"] for c in chars)
    base_h = chars[0]["bbox"][3] - chars[0]["bbox"][1]
    base_bottom = chars[0]["bbox"][3]
    out, in_sup = [], False
    for c in chars:
        h = c["bbox"][3] - c["bbox"][1]
        raised = (h < 0.75 * base_h and c["bbox"][3] < base_bottom - 0.2 * base_h
                  and (c["c"].isdigit() or c["c"] in "-+\u2212."))
        if raised and not in_sup:
            out.append("^")
        in_sup = raised
        out.append(c["c"])
    joined = "".join(out)
    # an exponent must carry a digit: a raised "." (CAD "STRU.") is not one
    if "^" in joined and not any(any(ch.isdigit() for ch in part) for part in joined.split("^")[1:]):
        return "".join(c["c"] for c in chars)
    return joined


# ---------------------------------------------------------------- health

def _ink_share(img: np.ndarray, bbox: list[float], pad: int = 2) -> tuple[float, float, float]:
    h, w = img.shape
    x0, y0, x1, y1 = bbox
    pw, ph = (x1 - x0) * w, (y1 - y0) * h
    X0, Y0 = max(0, int(x0 * w) - pad), max(0, int(y0 * h) - pad)
    X1, Y1 = min(w, int(np.ceil(x1 * w)) + pad), min(h, int(np.ceil(y1 * h)) + pad)
    patch = img[Y0:Y1, X0:X1]
    ink = float((patch < INK_LEVEL).mean()) if patch.size else 0.0
    return ink, pw, ph


def _overlap(a: list[float], b: list[float]) -> float:
    ix = max(0.0, min(a[2], b[2]) - max(a[0], b[0]))
    iy = max(0.0, min(a[3], b[3]) - max(a[1], b[1]))
    area = max(1e-12, (b[2] - b[0]) * (b[3] - b[1]))
    return ix * iy / area


def check_health(layer: PageLayer, img: np.ndarray, ocr_lines: list[dict] | None = None,
                 image_cover: float | None = None) -> dict:
    lines = [ln.strip() for ln in layer.text.splitlines() if ln.strip()]
    single = sum(1 for ln in lines if len(ln) == 1)
    single_share = single / len(lines) if lines else 0.0
    junk = len(lines) >= JUNK_MIN_LINES and single_share > JUNK_SINGLE_CHAR_SHARE

    hidden, micro = [], 0
    for t in layer.tokens:
        reason = None
        if t.render_mode == 3:
            reason = "render_mode_invisible"
        elif t.opacity is not None and t.opacity == 0:
            reason = "zero_opacity"
        elif t.bbox[0] > 1 or t.bbox[1] > 1 or t.bbox[2] < 0 or t.bbox[3] < 0:
            reason = "off_page"
        ink, pw, ph = _ink_share(img, t.bbox)
        if reason is None and (pw < MICRO_MAX_PX or ph < MICRO_MAX_PX):
            t.status = "micro"
            micro += 1
            continue
        # white text only hides on a light background; white on a dark band (section headers) is visible
        if reason is None and t.color == 0xFFFFFF and ink < 0.2:
            reason = "white_fill"
        if reason is None and pw >= HIDDEN_MIN_PX and ph >= HIDDEN_MIN_PX and ink < HIDDEN_MAX_INK:
            reason = "no_ink_on_render"
        if reason:
            t.status = "hidden"
            hidden.append({"text": t.text, "bbox": [round(v, 5) for v in t.bbox], "reason": reason,
                           "ink_share": round(ink, 4)})

    sup = []
    prev_text = {}
    for i, t in enumerate(layer.tokens):
        prev_text[id(t)] = layer.tokens[i - 1].text if i and layer.tokens[i - 1].line_key == t.line_key else ""
    for t in layer.tokens:
        n = t.text
        if t.rejoined:
            sup.append({"text": t.text, "rejoined": n, "how": "glyph_geometry"})
            t.norm = n
            continue
        if "^" in n:  # exponent already explicit in the text layer: nothing was lost
            t.norm = n
            continue
        m = _SUP_TEN.match(n)
        # "10-04" only counts after a multiplication sign ("x 10-04"); plain 100, 101 never do
        if m and prev_text[id(t)].lower() in ("x", "\u00d7", "*"):
            t.norm = f"{m.group(1)}^{m.group(2)}"
        else:
            m = _SUP_BRACKET.match(n)
            if m:
                t.norm = f"{m.group(1)}^{m.group(2)}"
        if t.norm:
            sup.append({"text": t.text, "rejoined": t.norm, "how": "flattened_pattern"})
        else:
            t.norm = t.text

    n_chars = len(re.sub(r"\s", "", layer.text))
    image_only = n_chars < IMAGE_ONLY_MIN_CHARS or (
        image_cover is not None and image_cover >= IMAGE_COVER_SHARE and len(layer.tokens) < 20)
    regions = []
    vis = [t for t in layer.tokens if t.status == "visible"]
    for ln in ocr_lines or []:
        if ln.get("score", 0) < OCR_MIN_SCORE or len(ln["text"].strip()) < 2:
            continue
        if not any(_overlap(t.bbox, ln["bbox"]) > 0.3 or _overlap(ln["bbox"], t.bbox) > 0.3 for t in vis):
            regions.append({"text_ocr": ln["text"], "bbox": [round(v, 5) for v in ln["bbox"]]})

    flags = []
    if junk:
        flags.append("junk_layer")
    if hidden:
        flags.append("hidden_text")
    if sup:
        flags.append("superscript_loss")
    if image_only:
        flags.append("image_only")
    if regions:
        flags.append("image_only_regions")
    if micro:
        flags.append("microtext")
    health = {
        "page_id": layer.page_id,
        "flags": flags,
        "junk_layer": {"flag": junk, "lines": len(lines), "single_char_lines": single,
                       "single_char_share": round(single_share, 4), "chars": n_chars},
        "hidden_text": hidden,
        "microtext_tokens": micro,
        "superscript_loss": sup,
        "image_only": {"flag": image_only, "chars": n_chars,
                       "image_cover": None if image_cover is None else round(image_cover, 3)},
        "image_only_regions": regions,
        "text_layer_usable": not junk and not image_only,
    }
    layer.health = health
    return health


def find_tokens(layer: PageLayer, value: str, include: tuple[str, ...] = ("visible",)) -> list[Token]:
    """Tokens (or runs of adjacent tokens on one line) whose text equals ``value``."""
    from .normalize import same_value, norm_text

    want = norm_text(value).replace(" ", "")
    hits = []
    toks = [t for t in layer.tokens if t.status in include]
    for i, t in enumerate(toks):
        if same_value(t.norm or t.text, value) or same_value(t.text, value):
            hits.append(t)
            continue
        acc = ""
        for j in range(i, min(i + 12, len(toks))):
            if toks[j].line_key != t.line_key:
                break
            acc += norm_text(toks[j].norm or toks[j].text).replace(" ", "")
            if acc == want:
                hits.append(t)
                break
            if not want.startswith(acc):
                break
    return hits
