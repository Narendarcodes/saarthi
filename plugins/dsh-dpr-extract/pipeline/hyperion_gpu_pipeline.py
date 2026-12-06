# Saarthi end-to-end GPU extraction pipeline (Kaggle or Colab).
#
# PDF -> page classification -> OCR / layout / tables (Docling) -> drawing understanding and
# targeted fact extraction (Qwen2.5-VL) -> facts with page, bbox and lineage -> embeddings
# (EmbeddingGemma-300m) -> export: facts.jsonl, page_classes.jsonl, drawings.jsonl,
# docling/<doc>.json, embeddings.npz, run_manifest.json.
#
# This file holds NO project data. Inputs are mounted at run time:
#   * the DPR PDFs (any folder under INPUT_ROOT, found by glob),
#   * aux/targets.json  (which parameter codes to read on which pages; no values),
#   * aux/chunks.jsonl  (evidence + standards chunk texts to embed, keyed by sha256),
#   * the EmbeddingGemma model folder (Kaggle model google/embeddinggemma, transformers).
# Outputs go to OUT_DIR. Import them locally with:  hyperion_extract.cli import-live <project> <out_dir>
import glob
import hashlib
import json
import os
import re
import subprocess
import sys
import time
import traceback

INPUT_ROOT = os.environ.get("HYP_INPUT_ROOT", "/kaggle/input")
OUT_DIR = os.environ.get("HYP_OUT_DIR", "/kaggle/working/out")
DRY = os.environ.get("HYP_DRY") == "1"            # CPU smoke test: no Docling, no VLM, no embeddings
VLM_ID = os.environ.get("HYP_VLM")  # default chosen from GPU memory: 7B on >= 28 GB total (2x T4), else 3B
MAX_PIXELS = int(os.environ.get("HYP_MAX_PIXELS", "0")) or None  # set from the device below
DRAWING_LIMIT = int(os.environ.get("HYP_DRAWING_LIMIT", "0"))       # max pages per drawing document (0 = all; CPU default 12 for Plan & Profile)
STAGES = set((os.environ.get("HYP_STAGES") or "docling,vlm_targets,vlm_drawings,embeddings").split(","))  # classify always runs
SHARD = os.environ.get("HYP_SHARD", "")   # "i/n": this run takes every n-th VLM job starting at i (targets + drawing pages), for splitting across machines
SH_I, SH_N = (int(x) for x in SHARD.split("/")) if SHARD else (0, 1)
EMBED_DIR = os.environ.get("HYP_EMBED_DIR")  # EmbeddingGemma folder; default: found under INPUT_ROOT
SPLIT_MODEL_MB = int(os.environ.get("HYP_SPLIT_MODEL_MB", "0"))  # >0: also write the saved embedder as <N MB parts (for size-limited transfer)
PIPELINE_VERSION = "hyperion-gpu-pipeline/2"


def on(stage):
    return stage in STAGES


_JOB = [-1]


def mine():
    _JOB[0] += 1
    return _JOB[0] % SH_N == SH_I

os.makedirs(OUT_DIR, exist_ok=True)
T0 = time.time()
TIMINGS = {}
LOG = open(os.path.join(OUT_DIR, "pipeline.log"), "a")


def log(*a):
    s = time.strftime("%H:%M:%S ") + " ".join(str(x) for x in a)
    print(s, flush=True)
    LOG.write(s + "\n"); LOG.flush()


def timed(name):
    class _T:
        def __enter__(self):
            self.t = time.time(); log("start", name)
        def __exit__(self, *e):
            TIMINGS[name] = round(time.time() - self.t, 1); log("done", name, TIMINGS[name], "s")
    return _T()


def sh(cmd):
    return subprocess.run(cmd, shell=True, capture_output=True, text=True).stdout.strip()


if not DRY:
    with timed("install"):
        os.system("nvidia-smi -L || true")
        os.system("pip install -q 'pymupdf>=1.24,<2' docling qwen-vl-utils 'sentence-transformers>=5.1' accelerate 2>&1 | tail -2")

import pymupdf  # noqa: E402

try:
    import torch as _t
    DEVICE = "cuda" if _t.cuda.is_available() else "cpu"
except Exception:
    DEVICE = "cpu"
if MAX_PIXELS is None:
    MAX_PIXELS = 1280 * 28 * 28 if DEVICE == "cuda" else 640 * 28 * 28
log("device", DEVICE)

# ---------------------------------------------------------------- inputs
PDFS = sorted(p for p in glob.glob(os.path.join(INPUT_ROOT, "**", "*.pdf"), recursive=True))
AUX = next((os.path.dirname(p) for p in glob.glob(os.path.join(INPUT_ROOT, "**", "targets.json"), recursive=True)), None)
SPEC = json.load(open(os.path.join(AUX, "targets.json"))) if AUX else {"targets": [], "type_vocab": []}


def sha256_file(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()


def role_of(name):
    n = name.lower()
    if "plan & profile" in n or "plan_and_profile" in n:
        return "plan_profile"
    if "tcs schedule" in n:
        return "tcs_schedule"
    if "tcs" in n:
        return "tcs_drawing"
    for k, r in (("traffic", "traffic_report"), ("pavement", "pavement_report"), ("main report", "main_report"),
                 ("schedule a", "schedule_a"), ("schedule b", "schedule_b"), ("schedule c", "schedule_c"), ("schedule d", "schedule_d")):
        if k in n:
            return r
    return "other"


DOCS = []
for p in PDFS:
    base = os.path.basename(p)
    orig = base.split("__", 1)[-1]           # dataset files are named <folder>__<file>
    DOCS.append({"path": p, "file": orig, "role": role_of(base), "sha256": sha256_file(p)})
log("pdfs", len(DOCS), [d["role"] for d in DOCS])


def find_doc(source_file):
    want = os.path.basename(source_file)
    return next((d for d in DOCS if d["file"] == want), None)


# ---------------------------------------------------------------- stage 1: page classification
def classify_page(page, role):
    text = page.get_text()
    chars = len(text.strip())
    W, H = page.rect.width, page.rect.height
    imgs = page.get_images(full=True)
    img_cover = 0.0
    for im in imgs[:20]:
        for r in page.get_image_rects(im[0])[:3]:
            img_cover += (r.width * r.height) / (W * H)
    try:
        n_draw = len(page.get_cdrawings()) if hasattr(page, "get_cdrawings") else len(page.get_drawings())
    except Exception:
        n_draw = -1
    landscape = W > H
    words = page.get_text("words")
    numeric = sum(1 for w in words if re.fullmatch(r"[\d.,+\-/%]+", w[4])) / max(1, len(words))
    if chars < 50 and img_cover > 0.5:
        cls = "scanned"
    elif role in ("tcs_drawing", "plan_profile") or (landscape and n_draw > 400 and chars < 4000):
        cls = "drawing"
    elif numeric > 0.35 and len(words) > 60:
        cls = "table"
    elif chars < 200:
        cls = "cover_or_blank"
    else:
        cls = "text"
    return {"class": cls, "chars": chars, "img_cover": round(img_cover, 3), "vector_paths": n_draw,
            "landscape": landscape, "numeric_ratio": round(numeric, 3), "text_layer_usable": chars >= 50}


PAGE_CLASSES = []
with timed("classify"):
    for d in DOCS:
        doc = pymupdf.open(d["path"])
        d["pages"] = len(doc)
        for i, page in enumerate(doc):
            c = classify_page(page, d["role"])
            c.update({"source_file": d["file"], "source_sha256": d["sha256"], "role": d["role"], "page_index": i,
                      "page_sha256": hashlib.sha256(page.get_text("rawdict").__repr__().encode()).hexdigest(),
                      "classifier_version": PIPELINE_VERSION + " heuristics"})
            PAGE_CLASSES.append(c)
log("classified pages", len(PAGE_CLASSES))

# ---------------------------------------------------------------- stage 2: Docling (OCR, layout, tables)
DOCLING = {}
DOCLING_TABLES = {}   # (file, page_index) -> [table grids]
if not DRY and on("docling"):
    with timed("docling"):
        try:
            from docling.datamodel.base_models import InputFormat
            from docling.datamodel.pipeline_options import PdfPipelineOptions, AcceleratorOptions
            from docling.document_converter import DocumentConverter, PdfFormatOption
            opts = PdfPipelineOptions(do_ocr=True, do_table_structure=True)
            opts.accelerator_options = AcceleratorOptions(device=DEVICE, num_threads=4)
            conv = DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=opts)})
            os.makedirs(os.path.join(OUT_DIR, "docling"), exist_ok=True)
            for d in DOCS:
                if d["role"] in ("plan_profile",):
                    continue            # vector drawings: read by the VLM, not the table model
                t = time.time()
                res = conv.convert(d["path"])
                dd = res.document.export_to_dict()
                json.dump(dd, open(os.path.join(OUT_DIR, "docling", d["sha256"][:16] + ".json"), "w"))
                for tb in res.document.tables:
                    prov = tb.prov[0] if tb.prov else None
                    if prov is None:
                        continue
                    grid = [[c.text for c in row] for row in tb.data.grid]
                    pg = prov.page_no - 1
                    ph = res.document.pages[prov.page_no].size.height if prov.page_no in res.document.pages else None
                    bb = prov.bbox
                    DOCLING_TABLES.setdefault((d["file"], pg), []).append({"grid": grid, "bbox_bl": [bb.l, bb.t, bb.r, bb.b], "page_h": ph})
                DOCLING[d["file"]] = {"tables": len(res.document.tables), "texts": len(res.document.texts), "seconds": round(time.time() - t, 1)}
                log("docling", d["file"], DOCLING[d["file"]])
        except Exception:
            log("docling failed", traceback.format_exc()[-1500:])
for c in PAGE_CLASSES:
    n = len(DOCLING_TABLES.get((c["source_file"], c["page_index"]), []))
    c["docling_tables"] = n
    if n and c["class"] == "text":
        c["class"] = "table"

# ---------------------------------------------------------------- stage 3: VLM
VLM = None
VLM_REV = None


def load_vlm():
    global VLM, VLM_REV
    import torch
    from transformers import AutoProcessor, Qwen2_5_VLForConditionalGeneration
    global VLM_ID
    if not VLM_ID:
        total = sum(torch.cuda.get_device_properties(i).total_memory for i in range(torch.cuda.device_count())) / 2**30 if DEVICE == "cuda" else 0
        VLM_ID = "Qwen/Qwen2.5-VL-7B-Instruct" if total >= 28 else "Qwen/Qwen2.5-VL-3B-Instruct"
        log("gpu memory GiB", round(total, 1), "->", VLM_ID)
    if DEVICE == "cuda":
        model = Qwen2_5_VLForConditionalGeneration.from_pretrained(VLM_ID, torch_dtype=torch.float16, device_map="auto")
    else:
        torch.set_num_threads(os.cpu_count() or 4)
        model = Qwen2_5_VLForConditionalGeneration.from_pretrained(VLM_ID, torch_dtype=torch.float32)
    proc = AutoProcessor.from_pretrained(VLM_ID, max_pixels=MAX_PIXELS)
    try:
        from huggingface_hub import model_info
        VLM_REV = model_info(VLM_ID).sha
    except Exception:
        VLM_REV = "unknown"
    VLM = (model, proc)


def render(page, long_side=1800):
    z = long_side / max(page.rect.width, page.rect.height)
    pix = page.get_pixmap(matrix=pymupdf.Matrix(z, z))
    from PIL import Image
    return Image.frombytes("RGB", (pix.width, pix.height), pix.samples)


def ask(img, prompt, max_new_tokens=1024):
    import torch
    from qwen_vl_utils import process_vision_info
    model, proc = VLM
    msgs = [{"role": "user", "content": [{"type": "image", "image": img}, {"type": "text", "text": prompt}]}]
    text = proc.apply_chat_template(msgs, tokenize=False, add_generation_prompt=True)
    ims, vids = process_vision_info(msgs)
    inp = proc(text=[text], images=ims, videos=vids, padding=True, return_tensors="pt").to(model.device)
    with torch.no_grad():
        out = model.generate(**inp, max_new_tokens=max_new_tokens, do_sample=False)
    return proc.batch_decode(out[:, inp.input_ids.shape[1]:], skip_special_tokens=True)[0]


def parse_json(s):
    s = s.strip()
    m = re.search(r"```(?:json)?\s*(.*?)```", s, re.S)
    if m:
        s = m.group(1)
    for opener, closer in (("{", "}"), ("[", "]")):
        i, j = s.find(opener), s.rfind(closer)
        if i != -1 and j > i:
            try:
                return json.loads(s[i:j + 1])
            except Exception:
                pass
    return None


def norm_bbox(page, rects):
    if not rects:
        return None
    W, H = page.rect.width, page.rect.height
    return [round(min(r[0] for r in rects) / W, 5), round(min(r[1] for r in rects) / H, 5),
            round(max(r[2] for r in rects) / W, 5), round(max(r[3] for r in rects) / H, 5)]


def locate(page, value, row_tokens=None):
    """bbox of the printed value (or of the line holding most of a row's tokens) in the text layer."""
    words = page.get_text("words")
    if row_tokens:
        want = {t.strip() for t in row_tokens if t and str(t).strip()}
        lines = {}
        for w in words:
            lines.setdefault(round((w[1] + w[3]) / 5), []).append(w)
        best, score = None, 1
        for ws in lines.values():
            hit = want & {w[4] for w in ws}
            if len(hit) > score:
                best, score = [w for w in ws if w[4] in want], len(hit)
        return norm_bbox(page, best) if best else None
    toks = str(value).split()
    if not toks:
        return None
    for k, w in enumerate(words):
        if w[4] == toks[0] and [x[4] for x in words[k:k + len(toks)]] == toks:
            return norm_bbox(page, words[k:k + len(toks)])
    hits = page.search_for(str(value))
    return norm_bbox(page, [tuple(hits[0])]) if hits else None


FACTS, DRAWINGS, VLM_CALLS = [], [], []


def vlm_call(d, pi, img, prompt, kind, max_new_tokens=1024):
    t = time.time()
    raw = ask(img, prompt, max_new_tokens)
    rec = {"source_file": d["file"], "source_sha256": d["sha256"], "page_index": pi, "kind": kind, "seconds": round(time.time() - t, 1),
           "prompt_sha256": hashlib.sha256(prompt.encode()).hexdigest(), "raw": raw}
    VLM_CALLS.append(rec)
    return raw, parse_json(raw)


SCALAR_PROMPT = ("You are reading one page of an Indian highway DPR. Find the value printed for: {label}{unit}.\n"
                 "Answer ONLY JSON: {{\"value\": \"<exactly as printed on the page, no unit unless printed together>\", "
                 "\"quote\": \"<the printed words around it>\", \"found\": true|false}}. Never compute or guess; if it is not on this page, found=false.")
TABLE_PROMPT = ("You are reading one page of an Indian highway DPR. Transcribe every data row of the table that has these printed columns: {cols}.\n"
                "{ctx}Answer ONLY a JSON list of objects with keys {keys}. Copy values exactly as printed (chainages like 123+450). "
                "Use \"\" for an empty cell. Do not invent rows.")
DRAWING_PROMPTS = {
    "tcs_drawing": ("This is a Typical Cross Section (TCS) drawing of a highway. Answer ONLY JSON: {\"tcs_ids\": [..printed TCS numbers..], "
                    "\"title\": \"..\", \"carriageway\": \"e.g. 4-lane divided\", \"elements\": [{\"name\": \"e.g. paved shoulder\", \"width_m\": \"as printed\"}], "
                    "\"pavement_layers\": [{\"layer\": \"..\", \"thickness_mm\": \"as printed\"}], \"drawing_no\": \"..\"}. Copy numbers exactly as printed."),
    "plan_profile": ("This is a Plan & Profile sheet of a highway. Answer ONLY JSON: {\"sheet_no\": \"..\", \"chainage_from\": \"..\", \"chainage_to\": \"..\", "
                     "\"structures\": [{\"chainage\": \"..\", \"type\": \"..\", \"span\": \"..\", \"status\": \"existing|proposed\"}], "
                     "\"curves\": [{\"hip_chainage\": \"..\", \"radius_m\": \"..\", \"design_speed_kmph\": \"..\"}], \"tcs_refs\": [\"..\"]}. Copy values exactly as printed."),
    "schedule_c": ("This page is from Schedule C (project facilities) of a highway concession. Answer ONLY JSON: {\"section\": \"..\", "
                   "\"items\": [{\"facility\": \"..\", \"chainage_or_location\": \"..\", \"side\": \"..\", \"details\": \"..\"}]}. Copy values exactly as printed."),
    "schedule_d": ("This page is from Schedule D (specifications and standards) of a highway concession. Answer ONLY JSON: {\"section\": \"..\", "
                   "\"items\": [{\"item\": \"..\", \"specification_or_standard\": \"..\", \"clause_or_reference\": \"..\"}]}. Copy values exactly as printed."),
}

if not DRY and (on("vlm_targets") or on("vlm_drawings")):
    with timed("vlm_load"):
        load_vlm()
    # 3a: targeted facts
    with timed("vlm_targets"):
        for t in (SPEC["targets"] if on("vlm_targets") else []):
            if not mine():
                continue
            d = find_doc(t["file"])
            if d is None:
                log("target doc missing", t["file"]); continue
            doc = pymupdf.open(d["path"]); page = doc[t["page_index"]]
            img = render(page)
            try:
                if t["kind"] == "scalar":
                    unit = f" (unit {t['unit']})" if t.get("unit") else ""
                    raw, js = vlm_call(d, t["page_index"], img, SCALAR_PROMPT.format(label=t["label"], unit=unit), "target_scalar", 256)
                    if js and js.get("found") and str(js.get("value", "")).strip():
                        v = str(js["value"]).strip()
                        FACTS.append({"kind": "scalar", "code": t["code"], "fact_key": t["code"], "label": t["label"], "raw_value": v,
                                      "unit": t.get("unit"), "quote": js.get("quote"), "bbox": locate(page, v),
                                      "source_file": d["file"], "source_sha256": d["sha256"], "page_index": t["page_index"],
                                      "engine": "qwen2.5-vl", "model": VLM_ID, "stage": "vlm_targeted"})
                else:
                    ctx_cols = {k: v for k, v in t["columns"].items() if v in ("Table", "Doc", "Group", "REF_ID", "ST_ID", "SC_ID", "SR_ID") or k == "fid"}
                    printed = {k: v for k, v in t["columns"].items() if k not in ctx_cols}
                    ctx = t.get("context") or {}
                    want_type = "type" in printed or "type" in t["columns"]
                    if "type" in t["columns"]:
                        printed["type"] = "structure type"
                    ctxs = ""
                    if want_type:
                        ctxs = "For the structure type use one of: " + ", ".join(SPEC.get("type_vocab", [])) + ".\n"
                    raw, js = vlm_call(d, t["page_index"], img, TABLE_PROMPT.format(cols=", ".join(printed.values()), ctx=ctxs,
                                                                                      keys=", ".join(printed.keys())), "target_table", 3072)
                    rows = js if isinstance(js, list) else (js or {}).get("rows", []) if isinstance(js, dict) else []
                    for n, r in enumerate(rows, 1):
                        if not isinstance(r, dict):
                            continue
                        val = {k: str(r.get(k, "")).strip() for k in printed}
                        for k in ("table", "doc", "group"):
                            if k in t["columns"]:
                                cv = ctx.get(t["columns"][k].title(), ctx.get(t["columns"][k], []))
                                val[k] = cv[0] if cv else ""
                        if "fid" in t["columns"]:
                            val["fid"] = f"{t['page_id']}-r{n}"
                        key = val.get(t["key"]) or f"r{n}"
                        if not key:
                            continue
                        FACTS.append({"kind": "table_row", "code": t["code"], "fact_key": f"{t['code']}.{key}", "label": f"{t['code']} {key}",
                                      "raw_value": json.dumps(val, ensure_ascii=False), "unit": None,
                                      "bbox": locate(page, None, [v for k, v in val.items() if k not in ("table", "doc", "group", "fid", "type") and v]),
                                      "row_tokens": [v for k, v in val.items() if k not in ("table", "doc", "group", "fid", "type") and v],
                                      "source_file": d["file"], "source_sha256": d["sha256"], "page_index": t["page_index"],
                                      "engine": "qwen2.5-vl", "model": VLM_ID, "stage": "vlm_targeted"})
            except Exception:
                log("target failed", t["page_id"], traceback.format_exc()[-800:])
    # 3b: drawing understanding
    with timed("vlm_drawings"):
        for d in (DOCS if on("vlm_drawings") else []):
            kind = {"tcs_drawing": "tcs_drawing", "plan_profile": "plan_profile", "schedule_c": "schedule_c", "schedule_d": "schedule_d"}.get(d["role"])
            if not kind:
                continue
            doc = pymupdf.open(d["path"])
            idx = list(range(len(doc)))
            lim = DRAWING_LIMIT or (12 if DEVICE == "cpu" and kind == "plan_profile" else 0)
            if lim and len(idx) > lim:
                idx = sorted({round(k * (len(idx) - 1) / (lim - 1)) for k in range(lim)})
                log("drawing sample", d["file"], idx)
            for i in idx:
                if not mine():
                    continue
                page = doc[i]
                try:
                    raw, js = vlm_call(d, i, render(page, (2000 if kind in ("tcs_drawing", "plan_profile") else 1600) if DEVICE == "cuda" else 1400), DRAWING_PROMPTS[kind], "drawing_" + kind, 1536)
                    DRAWINGS.append({"source_file": d["file"], "source_sha256": d["sha256"], "role": d["role"], "page_index": i,
                                     "kind": kind, "parsed": js, "ok": js is not None})
                    for c in PAGE_CLASSES:
                        if c["source_sha256"] == d["sha256"] and c["page_index"] == i:
                            c["vlm_kind"] = kind; c["vlm_parsed"] = js is not None
                except Exception:
                    log("drawing failed", d["file"], i, traceback.format_exc()[-600:])
            log("drawings", d["file"], sum(1 for x in DRAWINGS if x["source_sha256"] == d["sha256"]))
    try:
        import torch
        del VLM; torch.cuda.empty_cache()
    except Exception:
        pass

# ---------------------------------------------------------------- stage 4: embeddings
EMB = {}
if not DRY and on("embeddings"):
    with timed("embeddings"):
        try:
            import numpy as np
            import torch
            from sentence_transformers import SentenceTransformer
            cfg = sorted(glob.glob(os.path.join(INPUT_ROOT, "**", "embeddinggemma*", "**", "config_sentence_transformers.json"), recursive=True)
                         + glob.glob(os.path.join(INPUT_ROOT, "**", "config_sentence_transformers.json"), recursive=True))
            mdir = EMBED_DIR or os.path.dirname(cfg[0])
            m = SentenceTransformer(mdir, device=DEVICE, model_kwargs={"torch_dtype": torch.float32})
            rows = [json.loads(l) for l in open(os.path.join(AUX, "chunks.jsonl"))] if AUX else []
            vec = m.encode_document([r["text"] for r in rows], batch_size=32, normalize_embeddings=True, show_progress_bar=False)
            pages_txt = []
            for d in DOCS:
                doc = pymupdf.open(d["path"])
                for i, p in enumerate(doc):
                    pages_txt.append((d["sha256"], i, p.get_text()[:4000]))
            pvec = m.encode_document([t or " " for _, _, t in pages_txt], batch_size=16, normalize_embeddings=True, show_progress_bar=False)
            np.savez_compressed(os.path.join(OUT_DIR, "embeddings.npz"), chunk_sha=np.array([r["sha"] for r in rows]),
                                chunk_corpus=np.array([r["corpus"] for r in rows]), chunk_vec=vec.astype("float32"),
                                page_doc=np.array([s for s, _, _ in pages_txt]), page_index=np.array([i for _, i, _ in pages_txt]),
                                page_vec=pvec.astype("float32"))
            m.save(os.path.join(OUT_DIR, "embeddinggemma-300m"))
            if SPLIT_MODEL_MB:
                pdir = os.path.join(OUT_DIR, "embeddinggemma-300m-parts"); os.makedirs(pdir, exist_ok=True)
                os.system(f"cd '{OUT_DIR}' && tar cf - embeddinggemma-300m | split -b {SPLIT_MODEL_MB}m -d -a 3 - '{pdir}/model.tar.part' "
                          f"&& (cd '{pdir}' && sha256sum model.tar.part* > SHA256SUMS)")
            EMB = {"model_dir": mdir, "dims": int(vec.shape[1]) if len(rows) else 768, "chunks": len(rows), "pages": len(pages_txt),
                   "prompts": {k: m.prompts.get(k) for k in ("query", "document")}}
        except Exception:
            log("embeddings failed", traceback.format_exc()[-1500:])

# ---------------------------------------------------------------- export
def pkg_version(n):
    try:
        from importlib.metadata import version
        return version(n)
    except Exception:
        return None


gpu = []
try:
    import torch
    gpu = [torch.cuda.get_device_name(i) for i in range(torch.cuda.device_count())]
except Exception:
    pass
with open(os.path.join(OUT_DIR, "facts.jsonl"), "w") as f:
    for x in FACTS:
        x["model_revision"] = VLM_REV
        f.write(json.dumps(x, ensure_ascii=False) + "\n")
with open(os.path.join(OUT_DIR, "page_classes.jsonl"), "w") as f:
    for x in PAGE_CLASSES:
        f.write(json.dumps(x, ensure_ascii=False) + "\n")
with open(os.path.join(OUT_DIR, "drawings.jsonl"), "w") as f:
    for x in DRAWINGS:
        f.write(json.dumps(x, ensure_ascii=False) + "\n")
with open(os.path.join(OUT_DIR, "vlm_calls.jsonl"), "w") as f:
    for x in VLM_CALLS:
        f.write(json.dumps(x, ensure_ascii=False) + "\n")
TIMINGS["total"] = round(time.time() - T0, 1)
manifest = {
    "pipeline_version": PIPELINE_VERSION, "dry_run": DRY, "stages": sorted(STAGES), "shard": SHARD or "0/1", "finished_utc": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    "host": os.environ.get("KAGGLE_KERNEL_RUN_TYPE") and "kaggle" or ("colab" if "COLAB_GPU" in os.environ else sh("hostname")),
    "device": DEVICE, "gpu": gpu, "cpu_count": os.cpu_count(), "cuda": sh("nvidia-smi --query-gpu=name,memory.total,driver_version --format=csv,noheader") if not DRY else "",
    "models": {
        "vlm": {"id": VLM_ID, "revision": VLM_REV, "dtype": "float16" if DEVICE == "cuda" else "float32", "max_pixels": MAX_PIXELS, "device": DEVICE},
        "layout_ocr_tables": {"engine": "docling", "version": pkg_version("docling"), "docling_ibm_models": pkg_version("docling-ibm-models"),
                              "easyocr": pkg_version("easyocr")},
        "embeddings": {"id": "google/embeddinggemma-300m (weights from " + (EMB.get("model_dir") or "?") + ")", **EMB},
    },
    "packages": {n: pkg_version(n) for n in ("torch", "transformers", "sentence-transformers", "pymupdf", "docling", "qwen-vl-utils")},
    "documents": [{k: d[k] for k in ("file", "role", "sha256", "pages") if k in d} for d in DOCS],
    "docling": DOCLING, "counts": {"pages": len(PAGE_CLASSES), "facts": len(FACTS), "drawings": len(DRAWINGS),
                                   "drawings_parsed": sum(1 for x in DRAWINGS if x["ok"]), "vlm_calls": len(VLM_CALLS)},
    "timings_s": TIMINGS,
}
json.dump(manifest, open(os.path.join(OUT_DIR, "run_manifest.json"), "w"), indent=1)
log("manifest", json.dumps(manifest["counts"]), json.dumps(TIMINGS))
