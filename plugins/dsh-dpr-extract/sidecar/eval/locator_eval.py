"""Live locator eval (deliberately calls the configured model; never run from tests).
usage: python locator_eval.py <ground_truth.json> <out.json> [repeats]   (HYPERION_DSN of the database holding the project)
Scores each target: accepted page == ground truth (or nothing accepted when the truth is null), plus every
attempt's rejection reason. Reads only; writes nothing to the database."""
import json
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from hyperion_extract import db, locator as L, structures as S  # noqa: E402


def main(gt_path, out_path, repeats=1):
    gt = json.loads(Path(gt_path).read_text())
    conn = db.connect(os.environ["HYPERION_DSN"])
    llm, why = L.default_llm()
    if llm is None:
        sys.exit(f"model not available: {why}")
    revs = {r["doc_type"]: r for r in S._revisions(conn, gt["project"])}
    results, base_retrieve = [], L.retrieve
    for t in gt["targets"]:
        rev = revs.get(t["doc_type"])
        if rev is None:
            results.append({"id": t["id"], "skipped": "no revision"}); continue
        inj = [p - 1 for p in t.get("inject_candidates") or []]

        def retrieve(conn_, rid, q, texts, k=4, _inj=inj):
            hits = base_retrieve(conn_, rid, q, texts, k)
            have = {h["page"] for h in hits}
            return hits + [{"page": p, "lexical": None, "dense": None, "fused": 0.0, "via": "eval-injected"} for p in _inj if p not in have]
        L.retrieve = retrieve
        for n in range(repeats):
            rows, prov = S.locate_and_read(rev["storage_uri"], t["doc_type"], llm, conn=conn, revision_id=rev["id"])
            got = prov.get("page") if prov.get("located_by") == "llm" else None
            lp = prov.get("llm") or {}
            ok = got == t["page"]
            results.append({"id": t["id"], "run": n + 1, "truth": t["page"], "llm_page": got, "ok": ok,
                            "located_by": prov.get("located_by"), "final_page": prov.get("page"),
                            "attempts": (prov.get("attempts") or lp.get("attempts")),
                            "rejected": lp.get("rejected"), "ambiguous": prov.get("ambiguous") or lp.get("ambiguous")})
            print(json.dumps(results[-1], default=str)[:600])
        L.retrieve = base_retrieve
        conn.rollback()
    scored = [r for r in results if "ok" in r]
    summary = {"model": L.model_name(), "runs": len(scored), "correct": sum(r["ok"] for r in scored),
               "accuracy": round(sum(r["ok"] for r in scored) / max(1, len(scored)), 3),
               "first_attempt_page_right": sum(1 for r in scored if r["attempts"] and ((r["attempts"][0].get("accepted") and r["attempts"][0].get("page") == r["truth"])
                                                                         or (r["truth"] is None and r["attempts"][0].get("page") is None))),
               "retries_used": sum(1 for r in scored if r["attempts"] and len(r["attempts"]) > 1)}
    Path(out_path).write_text(json.dumps({"summary": summary, "results": results}, indent=1, default=str))
    print(json.dumps(summary))


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else 1)
