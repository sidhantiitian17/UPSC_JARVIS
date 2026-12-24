"""Scenarios: repair failed records from the raw text already in the dataset (specs/pyq-repair.feature)."""
from __future__ import annotations

from pyq.cli import main
from pyq.models import PaperDoc, Question, base_meta, make_id
from pyq.render import load_md, md_path, render_md
from pyq.repair import repair_all


def failed(n, raw):
    return Question(id=make_id("prelims", 2024, "gs-paper-1", n), phase="prelims", year=2024, paper="gs-paper-1",
                    number=n, page=3, status="failed", raw_text=raw)


def body(n, d="(d)"):
    return f"{n}. Which metal was used first here ?\n(a) Copper\n(b) Silver\n(c) Gold\n{d} Iron"


def dataset(tmp_path):
    parsed = failed(1, "")
    parsed.status, parsed.stem = "parsed", "Which river is long ?"
    parsed.options = dict(zip("abcd", ("A one", "B two", "C three", "D four"), strict=True))
    doc = PaperDoc(base_meta("prelims", 2024, "gs-paper-1", 3),
                   [parsed, failed(2, body(2, "(ad)")), failed(3, body(3) + "\n\n" + body(4))])
    path = md_path(tmp_path, doc.meta)
    path.parent.mkdir(parents=True)
    path.write_text(render_md(doc), encoding="utf-8", newline="\n")
    return path


def test_repair_recovers_and_reports_and_is_stable(tmp_path):
    path = dataset(tmp_path)
    counts = repair_all(tmp_path)
    assert (counts["before"], counts["after"]) == ({"parsed": 1, "failed": 2}, {"parsed": 4, "failed": 0})
    doc = load_md(path.read_text(encoding="utf-8"))
    assert [q.id[-3:] for q in doc.questions] == ["001", "002", "003", "004"]
    assert doc.questions[0].stem == "Which river is long ?" and doc.questions[0].raw_text == ""
    assert doc.questions[1].options["d"] == "Iron" and doc.questions[1].raw_text == body(2, "(ad)")
    assert all(q.answer is None and q.answer_source == "none" for q in doc.questions)
    assert "page-unconfirmed" not in doc.questions[2].review_flags
    first = path.read_bytes()
    repair_all(tmp_path)
    assert path.read_bytes() == first


def test_repair_command_writes_a_report(tmp_path, capsys):
    dataset(tmp_path)
    assert main(["--out", str(tmp_path), "repair"]) == 0
    assert "parsed 1 -> 4" in capsys.readouterr().out
    assert "| 2024 | gs-paper-1 | 1 | 2 | 4 | 0 |" in (tmp_path / "reports" / "repair.md").read_text(encoding="utf-8")
