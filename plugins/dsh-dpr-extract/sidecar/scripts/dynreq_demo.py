"""Draft IRC:37 requirements with the LLM, verify, read DPR values, evaluate. Writes JSON for the workbench.
Usage: python scripts/dynreq_demo.py draft|extract|evaluate   (env: HYPERION_DSN, HYPERION_LLM_*)"""
import json
import sys
from pathlib import Path

from hyperion_extract import dynreq as D
from hyperion_extract.db import connect

ED, PROJ = "IRC:37-2018", "NH753B"
CLAUSES = ["4.2.2", "4.3.1", "4.5.1.3", "4.5.1.4", "4.5.1.5", "4.6.1"]
OUT = Path(__file__).resolve().parents[4] / "ui" / "workbench" / "public" / "data"
REQ = D.REQ_DIR / "IRC37-2018.json"
VAL = OUT / "dynreq-values.json"
RES = OUT / "dynreq-results.json"
WANT = {  # key: (what to ask, keywords)
    "pavement.growth.2axle": ("adopted annual traffic growth rate in per cent for 2-axle trucks used for design traffic", ["growth rate", "Growth"]),
    "pavement.growth.bus": ("adopted annual traffic growth rate in per cent for buses used for design traffic", ["growth rate", "Growth"]),
    "pavement.design_period": ("design period in years adopted for flexible pavement design of the main carriageway", ["design period", "Design Period"]),
    "pavement.design_msa": ("design traffic in msa adopted for the flexible pavement design of the main carriageway", ["msa", "MSA"]),
    "pavement.cbr": ("design subgrade CBR in per cent", ["CBR"]),
}


def main(step):
    conn = connect()
    if step == "draft":
        allr = []
        for c in CLAUSES:
            rs = D.draft_clause(ED, c, D.clause_text(conn, ED, c))
            allr += rs
            for r in rs:
                print(c, r.get("kind"), r.get("strength"), "OK" if not r["problems"] else r["problems"], "|", r.get("plain"))
        REQ.parent.mkdir(parents=True, exist_ok=True)
        REQ.write_text(json.dumps(allr, indent=1, ensure_ascii=False))
    elif step == "extract":
        vals = {}
        for k, (ask, kw) in WANT.items():
            try:
                v = D.extract_value(conn, PROJ, k, ask, kw)
            except Exception as e:  # report, never guess
                v = {"rejected": True, "reason": str(e)[:200]}
            vals[k] = v
            print(k, json.dumps(v, ensure_ascii=False)[:300])
        VAL.write_text(json.dumps(vals, indent=1, ensure_ascii=False))
    elif step == "values":
        # Mistral key returned 401 on 10 Dec, so these were read by Hark; the code still verifies each quote on its page.
        P = "%Pavement Design%"
        row = "2029 842 1380 1370 50 18 0.00 0.73 1.37"
        man = {f"pavement.growth.{c}": (5.0, 19, "2026 to 2030 5.00 5.00 5.00 5.00 5.00 5.00") for c in ("bus", "lcv", "2axle", "3axle", "multi", "tractor")}
        man.update({"pavement.design_period": (20, 32, "The 20 Years Design Life is considered for the Design of Flexible Pavement."),
                    "pavement.design_msa": (75, 32, "the Design Traffic is considered as 75 MSA for Main Carriageway"),
                    "pavement.cbr": (10, 32, "The Design CBR of the subgrade for pavement design is considered as 10%."),
                    "pavement.ldf.table5_1": (0.75, 21, "LDF 0.75 Traffic 0.5"), "pavement.dir.table5_1": (0.5, 21, "LDF 0.75 Traffic 0.5"),
                    "pavement.vdf.2axle.table5_1": (3.84, 21, "VDF 0.02 3.84 7.29 4.50 1.50"),
                    "pavement.cvpd.2axle.2029": (1380, 21, row), "pavement.msa.2axle.2029": (0.73, 21, row)})
        vals = {k: D.verify_value(conn, PROJ, v, pg, q, P, "hark-read, quote verified") for k, (v, pg, q) in man.items()}
        for k, v in vals.items(): print(k, "REJECTED" if v.get("rejected") else f"{v['value']} p.{v['page']}")
        VAL.write_text(json.dumps(vals, indent=1, ensure_ascii=False))
    elif step == "evaluate":
        facts = D.facts_from_db(conn, PROJ)
        for k, v in json.loads(VAL.read_text()).items():
            if v and not v.get("rejected"):
                facts[k] = v
        kb = [r["edition"] for r in conn.execute("SELECT edition FROM standards.editions").fetchall()]
        project = {"road_category": "NH", "carriageway": "dual_two_lane", "pavement_type": "flexible", "has_traffic_data": True,
                   "design_msa": facts.get("pavement.design_msa", {}).get("value"), "_kb_standards": kb}
        project = {k: v for k, v in project.items() if v is not None}
        res = []
        texts = {}
        for r in json.loads(REQ.read_text()):
            t = texts.setdefault(r["clause_no"], D.clause_text(conn, ED, r["clause_no"]))
            r["problems"] = D.validate_spec(r, t)
            base = {"req_id": r["req_id"], "clause_no": r["clause_no"], "kind": r.get("kind"), "strength": r.get("strength"),
                    "plain": r.get("plain"), "verbatim": r.get("verbatim"), "applies_to": r.get("applies_to"), "status": r.get("status", "draft")}
            if r.get("problems"):
                res.append({**base, "state": "Draft rejected", "problems": r["problems"]})
                continue
            try:
                res.append({**base, **D.evaluate(r, facts, project)})
            except Exception as e:
                res.append({**base, "state": "Error", "error": str(e)[:200]})
        cited = D.cited_standards(conn, PROJ)
        missing = [{"code": c, **w} for c, w in sorted(cited.items()) if c not in kb]
        RES.write_text(json.dumps({"edition": ED, "project": PROJ, "missing_standards": missing, "kb": kb,
                                   "assumed": {"carriageway": "dual two-lane (implied by LDF 0.75; to be read from TCS / Schedule B)", "road_category": "NH"},
                                   "results": res}, indent=1, ensure_ascii=False))
        for x in res:
            print(x["req_id"], x["state"], x.get("needs", ""), [(c["dpr"], c["op"], c["irc"], c["ok"]) for c in x.get("checks", [])])


if __name__ == "__main__":
    main(sys.argv[1])
