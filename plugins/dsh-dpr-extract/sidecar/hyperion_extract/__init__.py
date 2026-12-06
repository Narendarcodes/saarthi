"""Saarthi DPR extraction sidecar (Phase A, CPU only).

M1 textlayer  - text and coordinate layer + text-layer health checks
M2 router     - rule-based page classifier and engine router
M6 reconcile  - fact reconciliation against text-layer evidence
M7 validators - deterministic and cross-document engineering checks

Everything here runs locally. No module makes a network call.
"""
__version__ = "0.1.0"
