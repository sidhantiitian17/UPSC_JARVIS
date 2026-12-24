"""Finding Tesseract on Windows, macOS and Linux. No real Windows or macOS here: paths are simulated."""

import json
import sys
from pathlib import Path

import pytest

from jarvis.mains import ocr, ocr_engine, ocr_worker


@pytest.fixture(autouse=True)
def reset():
    ocr_engine.use_owner_path(None)
    yield
    ocr_engine.use_owner_path(None)


def test_standard_places_per_platform():
    windows = ocr_engine.standard_places(
        "win32", {"ProgramFiles": r"C:\Program Files", "LOCALAPPDATA": r"C:\Users\a\AppData\Local"}
    )
    assert r"C:\Program Files\Tesseract-OCR\tesseract.exe" in windows
    assert r"C:\Users\a\AppData\Local\Programs\Tesseract-OCR\tesseract.exe" in windows
    mac = ocr_engine.standard_places("darwin", {})
    assert "/opt/homebrew/bin/tesseract" in mac and "/usr/local/bin/tesseract" in mac


def test_version_and_languages_are_checked(tmp_path, monkeypatch):
    program = tmp_path / "tesseract"
    program.write_text("x")
    calls = []

    def run(path, flag):
        calls.append(flag)
        return "tesseract 5.3.4\n leptonica" if flag == "--version" else "List of (3):\neng\nhin\nosd\n"

    monkeypatch.setattr(ocr_engine, "_run", run)
    found = ocr_engine.check(program, "owner")
    assert found.version == "5.3.4" and found.languages == ("eng", "hin")
    assert calls == ["--version", "--list-langs"]
    monkeypatch.setattr(ocr_engine, "_run", lambda *_: "GNU bash")
    assert ocr_engine.check(program, "owner") is None


def test_owner_path_comes_first_then_standard(tmp_path, monkeypatch):
    monkeypatch.setattr(ocr_engine, "standard_places", lambda *_: [str(tmp_path / "std" / "tesseract")])
    monkeypatch.setattr(ocr_engine.sys, "platform", "darwin")
    monkeypatch.setattr(ocr_engine, "_run", lambda _p, f: "tesseract 5.0" if f == "--version" else "x\neng")
    assert ocr_engine.find_engine(refresh=True) is None
    (tmp_path / "std").mkdir()
    (tmp_path / "std" / "tesseract").write_text("x")
    assert ocr_engine.find_engine(refresh=True).source == "standard"
    own = tmp_path / "tesseract"
    own.write_text("x")
    ocr_engine.use_owner_path(own)
    assert ocr_engine.find_engine().path == own
    own.unlink()
    assert ocr_engine.find_engine(refresh=True).source == "standard"


def test_windows_child_has_no_posix_options(monkeypatch):
    monkeypatch.setattr(ocr.sys, "platform", "win32")
    options = ocr.child_options()
    assert "start_new_session" not in options and options["creationflags"]
    env = ocr.child_env({"SystemRoot": r"C:\Windows", "TEMP": r"C:\T", "JARVIS_TOKEN": "secret"})
    assert env["SystemRoot"] == r"C:\Windows" and "JARVIS_TOKEN" not in env
    assert "/usr/bin" not in env["PATH"]


def test_frozen_app_starts_the_worker_through_its_own_program(monkeypatch):
    assert ocr.worker_command()[0] == sys.executable
    assert ocr.worker_command()[1].endswith("ocr_worker.py")
    monkeypatch.setattr(ocr.sys, "frozen", True, raising=False)
    assert ocr.worker_command() == [sys.executable, "--ocr-worker"]


def test_program_entry_hands_over_to_the_worker(monkeypatch):
    from jarvis import main

    seen = []
    monkeypatch.setattr(ocr_worker, "main", lambda argv: seen.append(argv) or 3)
    with pytest.raises(SystemExit) as done:
        main.main(["--ocr-worker", "--page", "1"])
    assert done.value.code == 3 and seen == [["--page", "1"]]


HEAD = "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext"


def row(block, par, line, word, conf, text):
    return f"5\t1\t{block}\t{par}\t{line}\t{word}\t10\t20\t30\t40\t{conf}\t{text}"


def test_words_become_paragraphs_with_exact_positions():
    tsv = "\n".join(
        [
            HEAD,
            "1\t1\t0\t0\t0\t0\t0\t0\t800\t900\t-1\t",
            row(1, 1, 1, 1, 96.5, "Fundamental"),
            row(1, 1, 1, 2, 40.25, 'Rig"hts'),
            row(1, 1, 2, 1, 90, "matter"),
            row(1, 1, 2, 2, 95, " "),
            row(1, 2, 1, 1, 88, "संविधान"),
        ]
    )
    page = ocr_worker.read_tsv(tsv)
    assert page["text"] == 'Fundamental Rig"hts\nmatter\n\nसंविधान'
    assert [page["text"][w["start"] : w["end"]] for w in page["words"]] == [w["text"] for w in page["words"]]
    assert page["words"][1]["confidence"] == 40.2 and page["words"][0]["box"] == [10, 20, 30, 40]
    assert page["confidence"] == pytest.approx(78.7, abs=0.1)
    empty = ocr_worker.read_tsv(HEAD + "\n")
    assert empty == {"text": "", "confidence": None, "words": []}


def test_large_scan_is_scaled_to_fit():
    scale = ocr_worker.fit_scale(612, 792)
    assert scale == pytest.approx(300 / 72)
    huge = ocr_worker.fit_scale(5100, 6600)
    assert 5100 * huge <= ocr_worker.MAX_READ_SIDE and 6600 * huge <= ocr_worker.MAX_READ_SIDE
    assert 5100 * 6600 * huge**2 <= ocr_worker.MAX_READ_PIXELS


def test_recognise_stops_when_asked_and_cleans_up(tmp_path, monkeypatch):
    engine = ocr_engine.Engine(path=Path("/x/tesseract"), version="5", languages=("eng",), source="owner")
    monkeypatch.setattr(ocr_engine, "find_engine", lambda **_: engine)
    monkeypatch.setattr(ocr, "worker_command", lambda: [sys.executable, "-c", "import time; time.sleep(60)"])
    pdf = tmp_path / "a.pdf"
    pdf.write_bytes(b"%PDF-")
    with pytest.raises(ocr.OcrStopped):
        ocr.recognise(pdf, page=1, stop=lambda: True)
    with pytest.raises(ocr.OcrUnavailable, match="long"):
        ocr.recognise(pdf, page=1, timeout=0.3)
    with pytest.raises(ValueError):
        ocr.recognise(tmp_path / "a.exe", page=1)
    with pytest.raises(ocr.OcrUnavailable, match="Hindi"):
        ocr.recognise(pdf, page=1, languages="hin")


def test_recognise_checks_the_worker_reply(tmp_path, monkeypatch):
    engine = ocr_engine.Engine(path=Path("/x/tesseract"), version="5", languages=("eng",), source="owner")
    monkeypatch.setattr(ocr_engine, "find_engine", lambda **_: engine)
    pdf = tmp_path / "a.pdf"
    pdf.write_bytes(b"%PDF-")
    word = {"text": "Wrong", "start": 0, "end": 5, "confidence": 9, "box": [0, 0, 1, 1]}
    reply = {"text": "Right", "confidence": 9, "words": [word], "page": 1, "width": 9, "height": 9}
    code = f"print({json.dumps(json.dumps(reply))})"
    monkeypatch.setattr(ocr, "worker_command", lambda: [sys.executable, "-c", code])
    with pytest.raises(ocr.OcrUnavailable, match="invalid"):
        ocr.recognise(pdf, page=1)
