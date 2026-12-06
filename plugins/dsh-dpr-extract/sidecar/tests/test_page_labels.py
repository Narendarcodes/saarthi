"""Printed page labels from running footers, and citation strings (synthetic pages only)."""
import pymupdf

from hyperion_extract.rag import cite
from hyperion_extract.registry import printed_label_from_text


def _page(footer, size=(595, 842), body=("2037 1249 2043 25.55",)):
    doc = pymupdf.open()
    p = doc.new_page(width=size[0], height=size[1])
    y = 80
    for line in body:
        p.insert_text((50, y), line, fontsize=10)
        y += 14
    p.insert_text((50, size[1] * 0.83), "2050 3862 4210 84.37", fontsize=10)  # table row above the footer band
    if footer:
        p.insert_text((50, size[1] - 30), footer, fontsize=9)
    return doc, p


def test_footer_forms():
    assert printed_label_from_text(_page("ACME in association with XYZ Page | 79")[1]) == "79"
    assert printed_label_from_text(_page("ACME IN ASSOCIATION WITH XYZ Page 14")[1]) == "14"
    assert printed_label_from_text(_page("DRAFT PROJECT REPORT ACME & XYZ 18")[1]) == "18"
    assert printed_label_from_text(_page("Page | 85", size=(842, 595))[1]) == "85"  # landscape


def test_no_footer_is_none():
    assert printed_label_from_text(_page(None)[1]) is None  # table numbers above the band are ignored
    assert printed_label_from_text(_page("ACME XYZ 0")[1]) is None


def test_cite():
    assert cite("Traffic.pdf", 155, "85") == "Traffic.pdf, p. 156 (printed 85)"
    assert cite("Traffic.pdf", 4, "5") == "Traffic.pdf, p. 5"
    assert cite("Traffic.pdf", 4, None) == "Traffic.pdf, p. 5"
    assert cite(None, 4, None) is None
