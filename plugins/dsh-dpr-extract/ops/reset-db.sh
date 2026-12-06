#!/bin/bash
# Drop + rebuild the hyperion DB from data-private: migrate, IRC:37-2018, rules, 9 PDFs, replay (+xdoc overlay), validate, gate, export, corridor.
# NOTE: revision ids are random UUIDs, so they change on every reset; corridor.json is regenerated with the new Schedule B id.
set -e
. /workspace/hyp-live/bin/env.sh
$PGBIN/pg_ctl -D $PGDATA status >/dev/null 2>&1 || $PGBIN/pg_ctl -D $PGDATA -o "-p 5433 -k /tmp -c listen_addresses=127.0.0.1" -l $HL/logs/pg.log start -w
$PGBIN/dropdb -h 127.0.0.1 -p 5433 --if-exists hyperion
$PGBIN/createdb -h 127.0.0.1 -p 5433 hyperion
$PGBIN/psql -h 127.0.0.1 -p 5433 -d hyperion -qc "create extension if not exists vector"
cd $SIDECAR
C="python3 -m hyperion_extract.cli"
[ -f $HL/bin/env-embed.sh ] && [ -d /workspace/hyp-live/models ] && . $HL/bin/env-embed.sh
export HYPERION_EMBED_AT_INGEST=0
$C migrate >/dev/null
$C ingest-standard $DP/IRC37-2018.pdf --source-url https://law.resource.org/pub/in/bis/irc/irc.gov.in.037.2019.pdf --edition IRC:37-2018 >/dev/null
$C load-rules >/dev/null
S=$DP/src
reg(){ $C register NH753B "$1" $2 --ingest > $HL/logs/reg-$2.json; }
reg "$S/Reports/NH 753B Traffic Survey Report.pdf" traffic_report
reg "$S/Reports/NH 753B - Pavement Design Report.pdf" pavement_report
reg "$S/Reports/NH 753B Draft DPR (Main Report)-R1.pdf" main_report
reg "$S/Technical Schedules (PDF Files)/Schedule A (NH-753B).pdf" schedule_a
reg "$S/Technical Schedules (PDF Files)/Schedule B (NH-753B).pdf" schedule_b
reg "$S/Technical Schedules (PDF Files)/Schedule C (NH-753B).pdf" schedule_c
reg "$S/Technical Schedules (PDF Files)/Schedule D (NH-753B).pdf" schedule_d
reg "$S/Typical Cross Sections/NH 753B TCS -02-09-2026.pdf" tcs_drawing
reg "$S/Typical Cross Sections/TCS Schedule NH-753B (02-09-2026).pdf" tcs_schedule
[ -f "$S/Plan & Profile & Alignment Data/NH 753B - Plan & Profile.pdf" ] && reg "$S/Plan & Profile & Alignment Data/NH 753B - Plan & Profile.pdf" plan_profile
if [ "${HYPERION_MODE:-live}" = replay ] && [ -f $DP/nh753b.map.rebuilt.json ]; then $C replay NH753B $DP/pkg --map $DP/nh753b.map.rebuilt.json > $HL/logs/replay.json; else echo "replay skipped: no map"; fi
if [ -f $DP/live/run_manifest.json ]; then $C import-live NH753B $DP/live > $HL/logs/import-live.json; cat $HL/logs/import-live.json; fi
[ -n "$HYPERION_EMBED_MODEL" ] && $C embed-backfill > $HL/logs/embed-backfill.json
$C validate NH753B > $HL/logs/validate.json; cat $HL/logs/validate.json
$C gate NH753B $HL/gate --repo-root /workspace/work/hyp > $HL/logs/gate.log; tail -c 300 $HL/logs/gate.log; echo
$C export-workbench NH753B /workspace/work/hyp/ui/workbench/public/data/hyperion-workbench.json
SB=$(python3 -c "import json;print(json.load(open('$HL/logs/reg-schedule_b.json'))['revision_id'])")
cd /workspace/work/hyp/ui/workbench && python3 scripts/extract_corridor.py "$S/Technical Schedules (PDF Files)/Schedule B (NH-753B).pdf" public/data/corridor.json --project NH753B --doc-id $SB
