# GPU pipeline

`hyperion_gpu_pipeline.ipynb` (same code as `hyperion_gpu_pipeline.py`) runs the extraction stages that need a GPU, on Kaggle or Colab:

1. Page classification (PyMuPDF heuristics, refined by Docling tables and the VLM on drawing pages).
2. OCR, layout and tables: Docling (layout model, TableFormer, EasyOCR for pages without a text layer).
3. Drawing understanding: Qwen2.5-VL on TCS drawings, Plan & Profile sheets, Schedule C and Schedule D pages.
4. Targeted facts: Qwen2.5-VL reads each parameter in `targets.json` on its page; the value's bbox comes from the page's text layer.
5. Embeddings: EmbeddingGemma-300m (768-d) for evidence and standards chunks and for every page.

Outputs: `facts.jsonl`, `page_classes.jsonl`, `drawings.jsonl`, `vlm_calls.jsonl` (raw model answers), `docling/*.json`, `embeddings.npz`, `run_manifest.json` (models and revisions, GPU, package versions, timings) and the saved embedding model.

Import locally: `python -m hyperion_extract.cli import-live <project> <run_dir>`. Facts are re-checked against the local text layer, so a value the model read but the page does not print is stored as a conflict. Runs are recorded with mode `live`, the engine, model revision and GPU.

No project data lives here. Inputs are private datasets attached at run time; outputs stay outside git.
