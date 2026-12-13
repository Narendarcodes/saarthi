import pytest
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


@pytest.fixture(autouse=True)
def no_remote_llm(monkeypatch):
    """Tests never reach a remote model: the shell's SAARTHI_ALLOW_REMOTE_LLM=1 (saarthi-up.sh) is dropped; a test that
    needs the locator's model mocks it or sets the opt-ins itself."""
    monkeypatch.delenv("SAARTHI_ALLOW_REMOTE_LLM", raising=False)
    monkeypatch.setenv("HYPERION_LOCATOR_LOG", "/dev/null")  # the locate audit log is not written by tests
