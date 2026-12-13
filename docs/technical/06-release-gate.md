# 06. Release gate (`saarthi-gate`)

Code: `plugins/dsh-dpr-extract/sidecar/hyperion_extract/gate.py` (120 lines), invoked by `cli.py:34`, `60-68`.

> Naming: no executable or script called `saarthi-gate` exists at `bf1a2dec78`. `pyproject.toml` declares no console scripts (`sidecar/pyproject.toml:1-24`). In code, "the gate" is the `gate` subcommand of the sidecar CLI. "saarthi-gate" is used here only as the familiar name (**UNVERIFIED** as a code name).

## 1. How to run

```bash
cd plugins/dsh-dpr-extract/sidecar
export HYPERION_DSN=...            # local Postgres; non-local hosts are refused (tools.ensure_local_dsn)
python -m hyperion_extract.cli gate <project> <outdir> [--repo-root ../../..]
```

* `run_gate()` runs read-only SQL. The CLI then calls `conn.rollback()`, writes `<outdir>/metrics.json` (the full result) and `<outdir>/report.md`, and prints `{"passed": ..., "blocking": {...}}` (`cli.py:60-67`).
* **Exit codes:** `0` when every blocking check passes, `1` when any fails (`cli.py:68`). An unhandled exception (no DSN, a non-local DSN raising `ToolError`, an SQL error) ends the Python process with a traceback and exit code 1, so a crash also reads as a failure (standard Python behaviour; there is no special handling in `cli.py`).
* The `report.md` header reads `Release gate: PASS|FAIL (<project>)`, then the commit, IST time and the label "candidate gold / synthetic; not expert-verified", followed by a table of blocking checks (`gate.py:112-120`).

## 2. Blocking checks

All blocking checks are computed in `run_gate()` (`gate.py:41-81`). The gate passes only if **all** of them are true (`gate.py:85`).

| Key | Passes when | How it is measured | Source |
|---|---|---|---|
| `lineage_contract_100pct` | 100% of live findings have complete lineage **and** there is at least 1 finding | `lineage_check()`: for each finding in a non-superseded run, `check_finding_lineage` is NULL, at least one `finding_lineage` row exists, every linked fact has filename, revision SHA, page index and raw value, and the rule is internal-consistency or has a clause | `gate.py:26-38`, `73` |
| `auto_accepted_unverified_outcomes_0` | no live run of a clause rule that is not `expert_confirmed` has state Passed or Failed | SQL count | `gate.py:43-46`, `74` |
| `applicability_safety_0` | no `MATCHED` applicability for a rule that is not `expert_confirmed` | SQL count | `gate.py:47-49`, `75` |
| `edition_separation_0` | no standards retrieval result comes from an edition other than the one the query filtered on | `retrieval_runs.results` joined to `standards.chunks` | `gate.py:50-53`, `76` |
| `scope_leakage_0` | no evidence retrieval result belongs to another project | `retrieval_runs.results` joined to `core.evidence_chunks` | `gate.py:54-56`, `77` |
| `citation_validity_100pct` | every `clause` evidence link of the project resolves to a `standards.clauses` row | LEFT JOIN count | `gate.py:57-60`, `78` |
| `hallucinated_clauses_0` | no rule card names a `clause_no` without a resolved `clause_id` | `card ? 'clause_no' AND clause_id IS NULL` | `gate.py:61-62`, `79` |
| `vram_release` | no live extraction groups, or all of them recorded `vram_check='released'` | runs with `vram_check` other than `remote_host` grouped by engine and mode | `gate.py:63-67`, `80` |
| `no_nhai_or_standards_data_in_git` (only with `--repo-root`) | `data_leak_scan()` finds nothing | below | `gate.py:71`, `82-83` |

Notes:
* `edition_separation_0` and `hallucinated_clauses_0` are **not filtered by project**. They check every retrieval run and rule in the database (`gate.py:50-53`, `61-62`).
* GPU imports set `vram_check='remote_host'`, so `import-live` runs are **excluded** from the VRAM check (`live_import.py:90`, `gate.py:66`).
* `lineage_contract_100pct` fails on an empty project (zero findings) (`gate.py:73`).

## 3. Lineage verification
Lineage is checked twice:
1. **At write time**, by the deferred constraint trigger `findings_lineage`, which raises at commit for a finding without a fact link, or without a clause link when one is required (`0003_validation.sql:71-86`).
2. **At release time**, by `lineage_check()`, which is stricter. It also requires each linked fact to have a filename, revision SHA-256, page index and raw value through `validation.finding_lineage` (`gate.py:26-38`).

`cli lineage <project>` lists violations with `findings.lineage_violations()` (`cli.py:24`, `102-103`, `findings.py:53-56`).

## 4. Data-leak scan
`data_leak_scan(root)` lists `git ls-files` (or walks the tree, skipping `node_modules` and `.git`, when git fails). It flags paths matching `\.pdf$`, `irc[._-]?gov[._-]?in`, `nh[-_ ]?753b`, `sagbara` or `netrang` (case-insensitive), except Markdown files directly under a `docs/` or `reports/` folder (`gate.py:17-19`, `103-109`). The scan checks **paths only, not file contents**.

## 5. Non-blocking output
`metrics.json` also carries (`gate.py:84-93`):
* `measures`: the raw counts behind each check, including `data_leaks`.
* `not_computed_here`: the seeded-fixtures (100%, 0 false positives) and known-issues (6/6) checks are pointed to `pytest tests/test_db_e2e.py` and are **not** claimed by the gate.
* `hardware`: "no live GPU run claimed", or the number of live engine groups.
* `provenance`: commit (argument, `GITHUB_SHA`, or `git rev-parse HEAD`), IST timestamp, input documents with SHA-256, engine groups, and the label.

## 6. Where it runs
* Manually or in the dev reset script: `ops/reset-db.sh` runs `gate NH753B ... --repo-root ...` after validation (`ops/reset-db.sh:33`).
* CI: the GitHub workflow does **not** run `cli gate` against a project. It runs the sidecar pytest suite (which includes gate tests on synthetic data, per `docs/CI-GATES.md`) and a CLI round trip (`.github/workflows/hyperion-ci.yml:96-107`, `plugins/dsh-dpr-extract/docs/CI-GATES.md:5-8`).
