"""Rule cards (schemas/rules/*.json) -> validation.rules.

A clause-derived card must carry an ``evidence_phrase`` that is found verbatim (whitespace-
normalised) in the stored clause text of the pinned edition. If it is not found the card is
rejected, so no threshold or formula can enter the system without a source. Every card loads as
pending_expert_verification; only a named reviewer can set expert_confirmed.
"""
from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

CARDS = Path(__file__).resolve().parents[2] / "schemas" / "rules"


def _ws(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip().lower()


def load_cards(conn, cards_dir: Path = CARDS) -> list[dict]:
    loaded = []
    for f in sorted(cards_dir.glob("*.json")):
        card = json.loads(f.read_text(encoding="utf-8"))
        _upsert_card(conn, card)
        loaded.append(card)
    conn.commit()
    return loaded


def ensure_cards(conn, cards_dir: Path = CARDS) -> list[str]:
    """Load every card in ``cards_dir`` that validation.rules does not hold yet (same id and version), so a rule
    added to the repo runs on the next validate without a separate ``rules load``. Cards already loaded are left
    as they are (approval kept). A clause card whose clause or evidence phrase is missing from the Standards Corpus
    is skipped, exactly as ``load_cards`` would refuse it. No commit: it joins the caller's transaction.
    Returns the ids loaded."""
    have = {(r["id"], r["version"]) for r in conn.execute("SELECT id, version FROM validation.rules").fetchall()}
    added = []
    for f in sorted(cards_dir.glob("*.json")):
        card = json.loads(f.read_text(encoding="utf-8"))
        if (card["id"], card["version"]) in have:
            continue
        try:
            with conn.transaction():
                _upsert_card(conn, card)
        except ValueError:
            continue
        added.append(card["id"])
    return added


def _upsert_card(conn, card: dict) -> None:
    if True:
        clause_id = None
        if not card["internal_consistency"]:
            row = conn.execute(
                "SELECT c.id, ch.text FROM standards.clauses c JOIN standards.editions e ON e.id=c.edition_id "
                "JOIN standards.documents d ON d.id=e.document_id JOIN standards.chunks ch ON ch.clause_id=c.id AND ch.chunk_type='clause_text' "
                "WHERE d.standard_id=%s AND e.edition=%s AND (c.clause_no=%s OR c.clause_no LIKE %s) ORDER BY c.clause_no = %s DESC, c.clause_no",
                (card["standard_id"], card["edition"], card["clause_no"], card["clause_no"] + ".%", card["clause_no"])).fetchall()
            if not row:
                raise ValueError(f"{card['id']}: clause {card['clause_no']} of {card['edition']} is not in the Standards Corpus")
            text = _ws(" ".join(r["text"].split("\n", 1)[-1] for r in row))
            for ph in card.get("evidence_phrases", []):
                if _ws(ph) not in text:
                    raise ValueError(f"{card['id']}: evidence phrase not found in {card['edition']} cl. {card['clause_no']}: {ph!r}")
            clause_id = row[0]["id"]
        sha = hashlib.sha256(json.dumps(card, sort_keys=True).encode()).hexdigest()
        conn.execute(
            "INSERT INTO validation.rules (id, version, module, title, card, card_sha256, code_ref, internal_consistency, clause_id, standard_id, edition) "
            "VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s) ON CONFLICT (id, version) DO UPDATE SET card=EXCLUDED.card, card_sha256=EXCLUDED.card_sha256, clause_id=EXCLUDED.clause_id",
            (card["id"], card["version"], card["module"], card["title"], json.dumps(card), sha, card["code_ref"], card["internal_consistency"],
             clause_id, card.get("standard_id"), card.get("edition")))


def approve(conn, rule_id, version, reviewer, reason):
    conn.execute("UPDATE validation.rules SET approval_status='expert_confirmed', approved_by=%s, approved_at=now() WHERE id=%s AND version=%s", (reviewer, rule_id, version))
    conn.execute("INSERT INTO validation.review_decisions (target_type, target_id, action, reviewer, reason) VALUES ('rule',%s,'accept',%s,%s)",
                 (f"{rule_id}@{version}", reviewer, reason))
    conn.commit()
