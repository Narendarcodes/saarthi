"""Transcribe one audio file with SraVaani-1.0 (default) or an IndicConformer checkpoint.

Sidecar entry for `@deepseek-ai/dsh-asr-nemo`: the host spawns
`python3 py/transcribe.py --model <model> --audio <file> --language <code>`
and reads one JSON object from stdout.

Engine is chosen by `--model`:
- a `.nemo` file -> AI4Bharat IndicConformer through NeMo (legacy path).
- anything else -> ARTPARK-IISc SraVaani-1.0 through transformers
  (`AutoModel`, `trust_remote_code=True`). Pass a local directory holding
  the downloaded snapshot so transcription stays offline. The model is gated
  (MIT licence; accept the terms on Hugging Face once, then download).

SraVaani detects the language itself; `--language` is echoed back unchanged.

Stdout contract: `{"text": "<transcript>", "language": "<code>"}`.
Any failure exits non-zero with a one-line explanation on stderr; stdout
stays empty so the host never parses a half-written transcript.
"""

import argparse
import json
import os
import sys


def parse_args(argv: list[str]) -> argparse.Namespace:
    """Define and parse the sidecar command line."""
    parser = argparse.ArgumentParser(description='Transcribe audio with SraVaani-1.0 or IndicConformer.')
    parser.add_argument('--model', required=True, help='Local SraVaani snapshot dir, or a .nemo checkpoint.')
    parser.add_argument('--audio', required=True, help='Audio file to transcribe.')
    parser.add_argument('--language', required=True, help='Language code (echoed; SraVaani auto-detects).')
    return parser.parse_args(argv)


def decode_text(hypothesis: object) -> str:
    """Project one hypothesis to plain text (plain strings or objects with `.text`)."""
    if isinstance(hypothesis, str):
        return hypothesis
    text = getattr(hypothesis, 'text', None)
    if isinstance(text, str):
        return text
    return str(hypothesis)


def transcribe_nemo(model_path: str, audio: str) -> list:
    """Legacy IndicConformer path."""
    from nemo.collections.asr.models import EncDecHybridRNNTCTCModel

    model = EncDecHybridRNNTCTCModel.restore_from(model_path)
    return model.transcribe([audio])


def transcribe_sravaani(model_ref: str, audio: str) -> list:
    """SraVaani-1.0 path. A local directory never touches the network."""
    if os.path.isdir(model_ref):
        os.environ.setdefault('HF_HUB_OFFLINE', '1')
    import torch
    from transformers import AutoModel

    device = 'cuda' if torch.cuda.is_available() else 'cpu'
    model = AutoModel.from_pretrained(model_ref, trust_remote_code=True).to(device).eval()
    with torch.inference_mode():
        return model.transcribe([audio], return_hypotheses=True)


def main(argv: list[str]) -> int:
    """Run the transcription and report the JSON outcome."""
    args = parse_args(argv)
    use_nemo = args.model.endswith('.nemo')
    try:
        runner = transcribe_nemo if use_nemo else transcribe_sravaani
        hypotheses = runner(args.model, args.audio)
    except ImportError as error:
        need = 'AI4Bharat NeMo (nemo-v2 branch)' if use_nemo else 'torch and transformers'
        print(f'asr-nemo: missing engine ({error}); install {need}.', file=sys.stderr)
        return 2
    except Exception as error:  # Engine, checkpoint, or audio failure: report, don't trace.
        print(f'asr-nemo: transcription failed: {error}', file=sys.stderr)
        return 1
    text = decode_text(hypotheses[0]).strip() if hypotheses else ''
    print(json.dumps({'text': text, 'language': args.language}, ensure_ascii=False))
    return 0


if __name__ == '__main__':
    raise SystemExit(main(sys.argv[1:]))
