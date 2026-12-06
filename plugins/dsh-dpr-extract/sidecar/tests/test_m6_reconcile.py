from fixtures import make_pdf
from hyperion_extract.reconcile import reconcile_fact
from hyperion_extract.textlayer import check_health, load_pdf_page


def layer(pdf, i):
    lay, img, ocr, cover = load_pdf_page(pdf, i, 100)
    check_health(lay, img, ocr, cover)
    return lay


def test_statuses(tmp_path):
    pdf = make_pdf(tmp_path / "s.pdf")
    p1, p2, p3 = layer(pdf, 0), layer(pdf, 1), layer(pdf, 2)
    assert reconcile_fact("a", p1, ("xiaomi-region", "31.42")).status == "verified"
    c = reconcile_fact("b", p1, ("xiaomi-region", "1.42"))          # lost leading digit
    assert c.status == "conflict" and not c.auto_accepted
    h = reconcile_fact("c", p2, ("xiaomi-region", "9.8765E-07"))
    assert h.status == "conflict" and "hidden" in h.reason
    o = reconcile_fact("d", p3, ("granite-2b", "7000"), ("xiaomi-region", "7000"))
    assert o.status == "ocr_sourced" and o.corroborated and o.auto_accepted
    o2 = reconcile_fact("e", p3, ("granite-2b", "7000"), ("xiaomi-region", "700"))
    assert o2.status == "ocr_sourced" and not o2.auto_accepted
    assert reconcile_fact("f", p1, ("x", None), ("y", None)).status == "unextracted"
    f = reconcile_fact("g", p1, ("x", None), ("xiaomi-region", "0.60"))
    assert f.status == "verified" and f.engine == "xiaomi-region"
