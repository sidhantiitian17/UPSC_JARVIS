"""Scenarios from specs/topper-answers.feature (engine side). Names in the small index are made up."""

import csv
import hashlib
import importlib.util
import io
import json
import re
import threading
import time
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.toppers import catalogue, links, names, questions, shelf, store
from jarvis.toppers.catalogue import Catalogue, Ranks, Snapshot
from tests.pdfgen import make_pdf

H = {"Authorization": "Bearer " + "t" * 32}
P = "/topper-answers"
HOST = "https://copies.example.org/"
RANKS = Ranks(
    {
        2023: {"source": "https://upsc.gov.in/2023.pdf", "people": {"1": "ASHA RAO", "2": "VEER PATIL OM", "3": "NILA SEN"}},  # noqa: E501
        2022: {"source": "https://upsc.gov.in/2022.pdf", "people": {"1": "KABIR DAS", "2": "MEERA JOSHI"}},
        2020: {"source": "https://static.pib.gov.in/2020.pdf", "people": {"1": "TARA NAIR"}},
    }
)


def table(rows, header):
    out = io.StringIO()
    writer = csv.writer(out, lineterminator="\n")
    writer.writerow(header)
    writer.writerows(rows)
    return out.getvalue()


def copies(*rows):
    """(topper, rank, year, paper, source, address)"""
    return table(
        [(i, t, a, y, p, int(p.startswith("Opt")), s, "ocr", 5, u) for i, (t, a, y, p, s, u) in enumerate(rows, 1)],  # noqa: E501
        catalogue.COPY_COLUMNS,
    )


def toppers(*rows):
    return table(rows, ("topper", "air", "year"))


def index(copy_rows, topper_rows=(), known=None):
    snapshot = Snapshot("2026-12-22", copies(*copy_rows), toppers(*topper_rows), {})
    return Catalogue(snapshot, RANKS, known or {}, "2026-12-25")


# Names


@pytest.mark.parametrize(
    ("a", "b", "alike"),
    [
        ("Asha Rao", "RAO ASHA", True),
        ("Veer Patil", "PATIL VEER OM", True),
        ("PrasannaKumar V", "PRASANNA KUMAR V", True),
        ("Nila Senn", "NILA SEN", True),
        ("A B", "ANIL BOSE", False),
        ("Asha Rao", "MEERA JOSHI", False),
        ("", "ASHA RAO", False),
    ],
)
def test_close_names(a, b, alike):
    assert names.close(a, b) is alike


# Filing


def test_order_labels_and_one_topper_in_one_place():
    found = index(
        [
            ("Meera Joshi", 2, 2022, "Essay", "Inst A", HOST + "1.pdf"),
            ("ASHA RAO", 1, 2023, "GS1", "Inst A", HOST + "2.pdf"),
            ("Asha Raao", 1, 2023, "GS1", "Inst B", HOST + "3.pdf"),
            ("Asha Rao", 40, 2019, "Optional — Sociology", "Inst B", HOST + "4.pdf"),
            ("Someone Else", "", "", "Other", "", HOST + "5.pdf"),
        ]
    )
    assert [(e.name, e.rank, e.year, len(e.copies)) for e in found.entries] == [
        ("Asha Rao", 1, 2023, 2),
        ("Meera Joshi", 2, 2022, 1),
        ("Asha Rao", 40, 2019, 1),
        ("Someone Else", None, None, 1),
    ]
    assert [c.label for c in found.entries[0].copies] == [
        "Asha Rao · AIR 1 · CSE 2023 · GS1 · copy 1",
        "Asha Rao · AIR 1 · CSE 2023 · GS1 · copy 2",
    ]
    assert found.entries[2].copies[0].label == "Asha Rao · AIR 40 · CSE 2019 · Sociology"
    assert found.entries[3].copies[0].label == (
        "Someone Else · rank not given · year not given · GS (paper not stated)"
    )


def test_rank_notes_never_hide_or_reorder_a_copy():
    found = index(
        [
            ("Meera Joshi", 2, 2023, "GS1", "A", HOST + "1.pdf"),  # UPSC has her at 2 in 2022
            ("Nila Sen", 2, 2023, "GS1", "A", HOST + "2.pdf"),  # UPSC has her at 3
            ("Nobody Known", 1, 2023, "GS1", "A", HOST + "3.pdf"),
            ("Old Timer", 5, 2015, "GS1", "A", HOST + "4.pdf"),
            ("Kabir Das", 1, "", "GS1", "A", HOST + "5.pdf"),
            ("Tara Nair", 1, 2020, "GS1", "A", HOST + "6.pdf"),
            ("Forest Person", 1, 2023, "Optional — Forest Service (IFS)", "A", HOST + "7.pdf"),
        ]
    )
    seen = {e.name: (e.rank, e.year, e.check.state, e.check.note) for e in found.entries}
    assert seen == {
        "Meera Joshi": (2, 2022, "matched", "Matches UPSC's 2022 list. The index says 2023."),
        "Nila Sen": (2, 2023, "differs", "UPSC's 2023 list has this name at rank 3."),
        "Nobody Known": (1, 2023, "not_matched", "Not matched to UPSC's list."),
        "Old Timer": (5, 2015, "no_list", "This app has no UPSC list for 2015."),
        "Kabir Das": (1, 2022, "matched", "Matches UPSC's 2022 list. The index gives no year."),
        "Tara Nair": (1, 2020, "matched", "Matches UPSC's list."),
        "Forest Person": (1, 2023, "no_list", "Forest Service copy. This app has no Forest Service list."),
    }
    in_2023 = [e.name for e in found.entries if e.year == 2023]
    assert in_2023 == ["Forest Person", "Nobody Known", "Nila Sen"]


def test_a_copy_takes_the_toppers_rank_only_when_nothing_contradicts_it():
    found = index(
        [
            ("Asha Rao", "", "", "GS1", "A", HOST + "1.pdf"),
            ("Asha Rao", "", 2023, "GS2", "A", HOST + "2.pdf"),
            ("Asha Rao", 1, "", "GS3", "A", HOST + "3.pdf"),
            ("Asha Rao", "", 2018, "GS4", "A", HOST + "4.pdf"),
        ],
        [("Asha Rao", 1, 2023)],
    )
    assert [(e.rank, e.year, len(e.copies)) for e in found.entries] == [(1, 2023, 3), (None, 2018, 1)]


@pytest.mark.parametrize(
    "bad",
    [
        "javascript:alert(1)",
        "file:///etc/passwd",
        "http://127.0.0.1/a.pdf",
        "http://localhost/a.pdf",
        "https://10.0.0.4/a.pdf",
        "https://[::1]/a.pdf",
        "https://user:pw@copies.example.org/a.pdf",
        "https://copies.example.org:8443/a.pdf",
        "https://printer.local/a.pdf",
        "https://copies.example.org/a b.pdf",
        "",
    ],
)
def test_addresses_that_are_not_public_pages_are_left_out(bad):
    found = index([("Asha Rao", 1, 2023, "GS1", "A", bad), ("Asha Rao", 1, 2023, "GS1", "A", HOST + "1.pdf")])
    assert [c.url for c in found.copies.values()] == [HOST + "1.pdf"] and found.skipped == 1


def test_search_and_filters():
    found = index(
        [
            ("Asha Rao", 1, 2023, "GS1", "Inst A", HOST + "1.pdf"),
            ("Asha Rao", 1, 2023, "Essay", "Inst B", HOST + "2.pdf"),
            ("Veer Patil", 2, 2023, "Optional — Law", "Inst B", HOST + "3.pdf"),
            ("Meera Joshi", 2, 2022, "GS1", "Inst A", HOST + "4.pdf"),
        ],
        known={HOST + "1.pdf": "not_served"},
    )

    def got(**kw):
        return [(e.name, len(c)) for e, c in found.search(**kw)]

    assert got(name="rao ash") == [("Asha Rao", 2)]
    assert got(name="om") == [("Veer Patil", 1)]  # a word only UPSC's spelling has
    assert got(year=2022) == [("Meera Joshi", 1)]
    assert got(paper="GS1") == [("Asha Rao", 1), ("Meera Joshi", 1)]
    assert got(paper="GS1", open_only=True) == [("Meera Joshi", 1)]
    assert got(subject="Law") == [("Veer Patil", 1)]
    assert got(source="Inst B") == [("Asha Rao", 1), ("Veer Patil", 1)]
    assert got(rank_from=2) == [("Veer Patil", 1), ("Meera Joshi", 1)]


# The packaged index


def test_packaged_index_is_the_published_one_and_holds_no_private_columns():
    built_in, ranks, _ = catalogue.packaged()
    digest = hashlib.sha256(built_in.copies.encode()).hexdigest()
    assert digest == "e61126fe101cb4ec9f055265157597d4a60d7c1b135591ba9b52f6df34b98a70"
    found = catalogue.load()
    assert len(found.copies) == 11157 and found.skipped == 0
    assert ranks.years == list(range(2025, 2016, -1))
    # From UPSC's lists: a rank and a name, only for people the index names, and nothing else.
    lists = json.loads((catalogue.DATA / "ranks.json").read_text(encoding="utf-8"))
    for year in lists.values():
        assert set(year) == {"source", "people"}
        for rank, name in year["people"].items():
            assert rank.isdigit() and isinstance(name, str)
            assert not re.search(r"\d|\b(?:OBC|EWS|PwBD)\b", name)
    assert sum(len(y["people"]) for y in lists.values()) <= len(found.entries)
    assert built_in.toppers.splitlines()[0] == "topper,air,year"
    first = found.search("shakti dubey")[0][0]
    assert (first.rank, first.year, first.check.state) == (1, 2024, "matched")
    assert sum(e.check.state == "matched" for e in found.entries) == 1801
    assert len({c.label for c in found.copies.values()}) == len(found.copies)


def test_a_topper_new_in_a_downloaded_index_is_not_called_unmatched():
    newer = Snapshot("2027-01-05", copies(("New Person", 5, 2025, "GS1", "A", HOST + "1.pdf")), toppers(), {})
    [entry] = catalogue.load(newer).entries
    assert (entry.check.state, entry.check.note) == ("no_list", "Not compared with UPSC's list yet.")


def test_the_data_builder_keeps_only_names_and_ranks_the_index_needs(tmp_path):
    path = Path(__file__).parents[3] / "tools/toppers/build_data.py"
    spec = importlib.util.spec_from_file_location("build_data", path)
    build_data = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(build_data)
    (tmp_path / "sources.json").write_text('{"2023": "https://upsc.gov.in/2023.pdf"}')
    (tmp_path / "2023.txt").write_text(
        "1234567 ASHA RAO EWS 900 200 1100 1\n1234568 VEER OM OBC 880 190 1070 2\n"
        "1234569 NILA SEN 870 180 1050 3"
    )
    rows = copies(
        ("Asha Rao", 1, 2023, "GS1", "A", HOST + "1.pdf"), ("Nila Sen", 2, 2023, "GS1", "A", HOST + "2.pdf")
    )
    built = json.loads(build_data.build_ranks(tmp_path, Snapshot("2026-12-22", rows, toppers(), {})))
    assert built == {
        "2023": {"source": "https://upsc.gov.in/2023.pdf", "people": {"1": "ASHA RAO", "3": "NILA SEN"}}
    }


def test_plain_http_addresses_open_over_https():
    # The app opens nothing over plain http, so such a link would do nothing when pressed.
    plain = "http://copies.example.org/1.pdf"
    found = index([("Asha Rao", 1, 2023, "GS1", "A", plain)])
    [copy] = found.entries[0].copies
    assert copy.url == HOST + "1.pdf"
    assert copy.key == catalogue.key_of(plain)  # the question list still finds it


# Question search


def test_find_same_and_similar_questions(tmp_path):
    rows = [
        {"question": "Q.3) Discuss the role of cooperative federalism in water disputes between States. (10 marks)", "page": "4", "pdf_url": HOST + "1.pdf"},  # noqa: E501
        {"question": "Discuss the role of cooperative federalism in water disputes between states. (10 marks)", "page": "9", "pdf_url": HOST + "2.pdf"},  # noqa: E501
        {"question": "How has cooperative federalism shaped water disputes among the States of India?", "page": "", "pdf_url": HOST + "3.pdf"},  # noqa: E501
        {"question": "Explain the causes of the Himalayan cloudbursts.", "page": "2", "pdf_url": HOST + "4.pdf"},  # noqa: E501
        {"question": "Why?", "page": "2", "pdf_url": HOST + "4.pdf"},
    ]
    path = tmp_path / "q.sqlite"
    assert questions.build(rows, path) == 3
    asked = "Examine the role of cooperative federalism in water disputes between States. 150 words"
    hits = questions.find(path, asked)
    assert [h.match for h in hits] == ["same", "similar"]
    assert hits[0].answers == [(catalogue.key_of(HOST + "1.pdf"), 4), (catalogue.key_of(HOST + "2.pdf"), 9)]
    assert hits[1].answers == [(catalogue.key_of(HOST + "3.pdf"), None)]
    assert questions.find(path, "Discuss. Examine.") == []
    assert questions.find(path, 'monetary "policy" OR (inflation*') == []


# Links


def answer_with(monkeypatch, *responses):
    calls, left = [], list(responses)

    def send(self, request):
        calls.append(request)
        response = left.pop(0)
        if isinstance(response, Exception):
            raise response
        return response

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", send)
    return calls


@pytest.mark.parametrize(
    ("response", "expected"),
    [
        (httpx.Response(206, content=b"%PDF-1.7 rest"), "opens"),
        (httpx.Response(200, content=b"<html>gone</html>"), "not_a_pdf"),
        (httpx.Response(403), "not_served"),
        (httpx.Response(404), "not_served"),
        (httpx.Response(503), "no_answer"),
        (httpx.ConnectError("no"), "no_answer"),
        (httpx.Response(302, headers={"location": "https://accounts.google.com/signin"}), "needs_permission"),
        (httpx.Response(302, headers={"location": "http://127.0.0.1/a.pdf"}), "no_answer"),
        (httpx.Response(302, headers={"location": "https://elsewhere.example.net/a.pdf"}), "no_answer"),
    ],
)
def test_checking_a_link(monkeypatch, response, expected):
    calls = answer_with(monkeypatch, response)
    assert links.check(HOST + "1.pdf", {"copies.example.org"}) == expected
    assert len(calls) == 1 and calls[0].headers["range"] == "bytes=0-1023"
    assert "authorization" not in calls[0].headers


def test_unknown_hosts_are_never_contacted(monkeypatch):
    calls = answer_with(monkeypatch)
    for url in ("https://elsewhere.example.net/a.pdf", "http://127.0.0.1/a.pdf"):
        with pytest.raises(PermissionError):
            links.check(url, {"copies.example.org", "127.0.0.1"})
    assert calls == []


# The API


@pytest.fixture
def client(tmp_path):
    with TestClient(create_app("t" * 32, data_dir=tmp_path / "data"), headers=H) as c:
        yield c


def test_browse_needs_no_network(client, monkeypatch):
    calls = answer_with(monkeypatch)
    assert client.get(P + "/status", headers={"Authorization": ""}).status_code == 401
    status = client.get(P + "/status").json()
    assert (status["copies"], status["question_search"], status["generated"]) == (11157, False, "2026-12-22")
    page = client.get(P + "/toppers").json()
    assert page["total"] == status["toppers"] and len(page["items"]) == 25
    assert page["items"][0]["year"] == 2025
    second = client.get(P + "/toppers", params={"offset": 25}).json()["items"]
    assert not {i["id"] for i in second} & {i["id"] for i in page["items"]}
    detail = client.get(f"{P}/toppers/{page['items'][0]['id']}").json()
    assert detail["copies"] == len(detail["items"]) and detail["items"][0]["label"].startswith(detail["name"])
    assert client.get(P + "/toppers/nope").status_code == 404
    assert client.post(P + "/questions/find", json={"question": "Discuss federalism"}).status_code == 409
    assert client.post(P + "/copies/nope/check").status_code == 404
    assert calls == []


def a_copy(client, name="shakti dubey"):
    entry = client.get(P + "/toppers", params={"name": name}).json()["items"][0]
    return client.get(f"{P}/toppers/{entry['id']}").json()["items"][0]


def test_offline_checks_no_link(client, monkeypatch):
    copy = a_copy(client)
    calls = answer_with(monkeypatch)
    assert client.put("/study-ai", json={"offline": True}).status_code == 200
    refused = client.post(f"{P}/copies/{copy['key']}/check")
    assert refused.status_code == 503 and "offline" in refused.json()["detail"].lower()
    assert client.get(f"{P}/toppers", params={"name": "shakti"}).json()["total"] >= 1
    assert calls == []


def test_going_offline_stops_a_redirect(monkeypatch):
    away = httpx.Response(302, headers={"location": HOST + "2.pdf"})
    calls = answer_with(monkeypatch, away, httpx.Response(200, content=b"%PDF-1.7"))
    offline = lambda: "offline" if calls else None  # noqa: E731
    with pytest.raises(links.Stopped):
        links.check(HOST + "1.pdf", {"copies.example.org"}, offline)
    assert len(calls) == 1


def test_save_add_pdf_and_forget(client, tmp_path):
    copy = a_copy(client)
    assert client.get(P + "/saved").json() == {"items": []}
    assert client.put(f"{P}/saved/{copy['key']}").json()["saved"] is True
    assert client.put(f"{P}/saved/{copy['key']}").status_code == 200
    mine = tmp_path / "download (3).pdf"
    mine.write_bytes(make_pdf(["Typed answer on federalism and water."]))
    added = client.post(f"{P}/saved/{copy['key']}/pdf", json={"path": str(mine)}).json()
    assert added["document_pages"] == 1
    book = client.get(f"/library/documents/{added['document_id']}").json()
    assert book["title"] == shelf.file_name(copy["label"])
    kept = list((tmp_path / "data/topper-answers/pdfs").iterdir())
    assert [p.stem for p in kept] == [book["title"]] and mine.exists()
    # The same file again is one Library book and one kept file.
    again = client.post(f"{P}/saved/{copy['key']}/pdf", json={"path": str(mine)}).json()
    assert again["document_id"] == added["document_id"]
    assert len(list((tmp_path / "data/topper-answers/pdfs").iterdir())) == 1
    categories = {c["id"]: c for c in client.get("/privacy/summary").json()["categories"]}
    assert categories["topper_copies"]["count"] == 1
    assert client.delete(f"{P}/saved/{copy['key']}").status_code == 204
    assert client.get(P + "/saved").json() == {"items": []}
    assert client.get(f"/library/documents/{added['document_id']}").status_code == 200


@pytest.mark.parametrize("own_file", ["there", "gone"])
def test_a_pdf_already_in_the_library_stays_a_working_book(client, tmp_path, own_file):
    first = tmp_path / "My federalism notes.pdf"
    first.write_bytes(make_pdf(["Typed answer on federalism and water. " * 8, "Second page of it. " * 12]))
    book = client.post("/library/documents", json={"path": str(first)}).json()
    client.put(f"/library/documents/{book['id']}/position", json={"page": 2})
    again = tmp_path / "download.pdf"
    again.write_bytes(first.read_bytes())
    if own_file == "gone":
        first.unlink()
    copy = a_copy(client)
    added = client.post(f"{P}/saved/{copy['key']}/pdf", json={"path": str(again)}).json()
    assert added["document_id"] == book["id"]
    after = client.get(f"/library/documents/{book['id']}").json()
    assert (after["title"], after["last_page"]) == (book["title"], 2)
    assert client.get(f"/library/documents/{book['id']}/file").status_code == 200
    assert client.get("/library/search", params={"q": "federalism"}).json()
    kept = list((tmp_path / "data/topper-answers/pdfs").iterdir())
    assert len(kept) == (1 if own_file == "gone" else 0)
    assert again.exists()


def test_a_web_page_saved_as_pdf_is_refused(client, tmp_path):
    copy = a_copy(client)
    page = tmp_path / "copy.pdf"
    page.write_text("<html>Sign in</html>")
    refused = client.post(f"{P}/saved/{copy['key']}/pdf", json={"path": str(page)})
    assert refused.status_code == 422 and "not a PDF" in refused.json()["detail"]
    assert client.get(P + "/saved").json() == {"items": []}


@pytest.mark.parametrize("label", ['A/B: "C" · AIR 1 · CSE 2024 · GS1', "x" * 400, "Name. · rank not given"])
def test_file_names_work_on_windows(label):
    name = shelf.file_name(label)
    assert name and len(name) <= 150 and not re.search(r'[<>:"/\\|?*]', name) and name[-1] not in " ."


# Getting a newer index


def published(copy_rows, topper_rows=(), question_rows=()):
    files = {
        "copies.csv": copies(*copy_rows).encode(),
        "toppers.csv": toppers(*topper_rows).encode(),
        "questions.csv": table(question_rows, ("copy_id", "page", "marks", "word_limit", "question", "pdf_url")).encode(),  # noqa: E501
    }
    sums = {n: {"bytes": len(b), "sha256": hashlib.sha256(b).hexdigest()} for n, b in files.items()}
    files["manifest.json"] = json.dumps({"generated": "2027-01-05", "files": sums}).encode()
    return files


NEW = published(
    [("Shakti Dubey", 1, 2024, "GS1", "Inst A", HOST + "1.pdf")],
    [("Shakti Dubey", 1, 2024)],
    [(1, 7, 10, 150, "Discuss the role of cooperative federalism in water disputes.", HOST + "1.pdf")],
)


def serve(monkeypatch, files, gate=None, at="questions.csv"):
    asked = []

    def send(self, request):
        name = str(request.url).removeprefix(store.BASE)
        asked.append(name)
        if gate and name == at:
            gate.wait(5)
        return httpx.Response(200, content=files[name]) if name in files else httpx.Response(404)

    monkeypatch.setattr(httpx.HTTPTransport, "handle_request", send)
    return asked


def finished(client):
    for thread in threading.enumerate():
        if thread.name == "topper-index":
            thread.join(20)
    return client.get(P + "/status").json()


def test_update_with_question_search(client, monkeypatch, tmp_path):
    asked = serve(monkeypatch, NEW)
    assert client.post(P + "/update", json={"questions": True}).json()["status"] == "running"
    status = finished(client)
    assert (status["update"]["status"], status["copies"], status["generated"]) == ("done", 1, "2027-01-05")
    assert asked == ["manifest.json", "copies.csv", "toppers.csv", "questions.csv"]
    question = {"question": "Role of cooperative federalism in water disputes"}
    found = client.post(P + "/questions/find", json=question)
    (hit,) = found.json()["items"]
    assert hit["match"] == "same" and hit["answers"][0]["page"] == 7
    assert hit["answers"][0]["copy"]["label"] == "Shakti Dubey · AIR 1 · CSE 2024 · GS1"
    # Still there after a restart, and only one downloaded index is kept.
    client.post(P + "/update", json={})
    assert finished(client)["question_search"] is True
    assert len(list((tmp_path / "data/topper-answers").glob("index-*"))) == 1
    with TestClient(create_app("t" * 32, data_dir=tmp_path / "data"), headers=H) as again:
        assert again.get(P + "/status").json()["copies"] == 1


@pytest.mark.parametrize("fault", ["missing", "changed", "too long", "wrong columns", "empty"])
def test_a_bad_download_changes_nothing(client, monkeypatch, tmp_path, fault):
    files = dict(NEW)
    if fault == "missing":
        del files["toppers.csv"]
    elif fault == "changed":
        files["copies.csv"] = files["copies.csv"].replace(b"GS1", b"GS2")
    elif fault == "too long":
        files["copies.csv"] += b"x"
    elif fault == "wrong columns":
        files = published([]) | {"copies.csv": b"a,b\n1,2\n"}
        manifest = json.loads(files["manifest.json"])
        body = files["copies.csv"]
        manifest["files"]["copies.csv"] = {"bytes": len(body), "sha256": hashlib.sha256(body).hexdigest()}
        files["manifest.json"] = json.dumps(manifest).encode()
    else:
        files = published([])
    serve(monkeypatch, files)
    client.post(P + "/update", json={"questions": False})
    status = finished(client)
    assert status["update"]["status"] == "failed" and status["copies"] == 11157
    assert [p.name for p in (tmp_path / "data/topper-answers").iterdir()] == []


def test_cancel_keeps_the_old_index(client, monkeypatch, tmp_path):
    gate = threading.Event()
    serve(monkeypatch, NEW, gate)
    client.post(P + "/update", json={"questions": True})
    client.post(P + "/update/cancel")
    gate.set()
    status = finished(client)
    assert status["update"]["status"] == "cancelled" and status["copies"] == 11157
    assert list((tmp_path / "data/topper-answers").iterdir()) == []


def test_offline_starts_no_update(client, monkeypatch):
    asked = serve(monkeypatch, NEW)
    assert client.put("/study-ai", json={"offline": True}).status_code == 200
    refused = client.post(P + "/update", json={})
    assert refused.status_code == 503 and "offline" in refused.json()["detail"].lower()
    assert finished(client)["update"]["status"] == "idle" and asked == []


def test_going_offline_stops_a_running_update(client, monkeypatch):
    before = client.get(P + "/status").json()
    gate = threading.Event()
    asked = serve(monkeypatch, NEW, gate, at="copies.csv")
    client.post(P + "/update", json={"questions": True})
    for _ in range(100):
        if "copies.csv" in asked:
            break
        time.sleep(0.05)
    assert client.put("/study-ai", json={"offline": True}).status_code == 200
    gate.set()
    after = finished(client)
    assert after["update"]["status"] == "cancelled" and "offline" in after["update"]["message"].lower()
    assert asked == ["manifest.json", "copies.csv"] and after["copies"] == before["copies"]


def test_a_damaged_download_falls_back_to_the_packaged_index(client, monkeypatch, tmp_path):
    serve(monkeypatch, NEW)
    client.post(P + "/update", json={})
    finished(client)
    (folder,) = (tmp_path / "data/topper-answers").glob("index-*")
    (folder / "copies.csv").write_text("broken")
    with TestClient(create_app("t" * 32, data_dir=tmp_path / "data"), headers=H) as again:
        assert again.get(P + "/status").json()["copies"] == 11157


def test_a_saved_copy_survives_an_index_without_it(client, monkeypatch):
    copy = a_copy(client, "garima lohia")
    client.put(f"{P}/saved/{copy['key']}")
    serve(monkeypatch, NEW)
    client.post(P + "/update", json={})
    finished(client)
    (kept,) = client.get(P + "/saved").json()["items"]
    assert kept["label"] == copy["label"] and kept["source"] == "No longer in the index"


def test_question_file_is_closed_after_use(tmp_path):
    path = tmp_path / "q.sqlite"
    questions.build([{"question": "Discuss the monsoon in detail", "page": "1", "pdf_url": HOST}], path)
    questions.find(path, "monsoon detail")
    path.unlink()  # Windows refuses this while a connection is open
