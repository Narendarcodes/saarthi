import pytest

from fixtures import make_pdf
from hyperion_extract.textlayer import check_health, find_tokens, load_pdf_page


@pytest.fixture(scope="module")
def pdf(tmp_path_factory):
    return make_pdf(tmp_path_factory.mktemp("m1") / "synthetic.pdf")


def health(pdf, i):
    layer, img, ocr, cover = load_pdf_page(pdf, i, 100)
    return layer, check_health(layer, img, ocr, cover)


def test_clean_page_has_no_red_flags(pdf):
    _, h = health(pdf, 0)
    assert not {"junk_layer", "hidden_text", "image_only"} & set(h["flags"])


def test_superscript_rejoined(pdf):
    layer, h = health(pdf, 0)
    assert "superscript_loss" in h["flags"]
    assert any(t.text == "10^-08" for t in layer.tokens)


def test_hidden_white_text_flagged_and_excluded(pdf):
    layer, h = health(pdf, 1)
    assert "hidden_text" in h["flags"]
    assert [x["text"] for x in h["hidden_text"]] == ["9.8765E-07"]
    assert not find_tokens(layer, "9.8765E-07")                 # not visible evidence
    assert find_tokens(layer, "9.8765E-07", include=("hidden",))
    assert find_tokens(layer, "12345678")


def test_junk_layer(pdf):
    _, h = health(pdf, 2)
    assert h["junk_layer"]["flag"] and "junk_layer" in h["flags"]
    assert not h["text_layer_usable"]


def test_image_only(pdf):
    _, h = health(pdf, 3)
    assert h["image_only"]["flag"] and h["image_only"]["image_cover"] >= 0.6  # square raster on A4 keeps its aspect: ~0.71
