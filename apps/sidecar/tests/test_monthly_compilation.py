"""Full-month metadata compilation: explicit receipt and local no-clobber publication."""

import hashlib
import re

from fastapi.testclient import TestClient

from tests.test_current_affairs import AUTH, BASE, SOURCE, offline_app
from tests.test_current_affairs_monthly import install_no_network

PATH = f"{BASE}/monthly/compilation"
MONTH = "2027-01"


def seed(app, count=101):
    state = app.state.jarvis
    with state.lock:
        state.conn.executemany(
            "insert into current_affairs_entry values (?,?,?,?,?)",
            [
                (
                    SOURCE,
                    f"https://pib.gov.in/PressReleasePage.aspx?PRID={9000000 + i}",
                    f"https://www.pib.gov.in/PressReleasePage.aspx?PRID={9000000 + i}",
                    f"Fictional compiled headline {i:04d}",
                    "2027-01-02T06:00:00+00:00",
                )
                for i in range(count)
            ],
        )


def ticket(client):
    res = client.get(PATH, headers=AUTH, params={"month": MONTH})
    assert res.status_code == 200, res.text
    return res.json()


def save(client, preview, **change):
    body = {
        "month": MONTH,
        "digest": preview["digest"],
        "save_token": preview["save_token"],
        "confirmed": True,
    }
    return client.post(PATH, headers=AUTH, json={**body, **change})


def test_complete_snapshot_and_explicit_no_clobber(tmp_path, monkeypatch):
    install_no_network(monkeypatch)
    app = offline_app(tmp_path)
    with TestClient(app) as c:
        seed(app)
        vault = tmp_path / "vault"
        vault.mkdir()
        assert c.put("/settings", headers=AUTH, json={"vault_path": str(vault)}).status_code == 200
        assert c.get(PATH, params={"month": MONTH}).status_code == 401
        p = ticket(c)
        assert p["total"] == 101 and p["vault_available"] is True
        assert p["markdown"].count("Fictional compiled headline ") == 101
        assert (
            "All currently saved entries" in p["markdown"] and "not a complete news record" in p["markdown"]
        )
        assert p["digest"] == hashlib.sha256(p["markdown"].encode()).hexdigest()
        assert str(vault) not in str(p) and not list(vault.iterdir())
        assert save(c, p, confirmed=False).status_code == 422
        assert save(c, p, save_token="0" * 32 + "." + "0" * 64).status_code == 409
        assert save(c, p, month="2027-02").status_code == 409
        dest = vault / p["filename"]
        dest.write_text("Owner file", encoding="utf-8")
        assert save(c, p).status_code == 409
        assert dest.read_text() == "Owner file"
        dest.unlink()
        p = ticket(c)
        res = save(c, p)
        assert res.status_code == 201 and res.json()["digest"] == p["digest"]
        assert dest.read_bytes() == p["markdown"].encode()
        dest.unlink()
        assert save(c, p).status_code == 409 and not list(vault.iterdir())


def test_preview_only_without_vault_stale_and_wrong_folder_refuse(tmp_path):
    app = offline_app(tmp_path)
    with TestClient(app) as c:
        seed(app, 1)
        p = ticket(c)
        assert p["vault_available"] is False and p["save_token"] is None and p["expires_at"] is None
        first = tmp_path / "first"
        first.mkdir()
        second = tmp_path / "second"
        second.mkdir()
        c.put("/settings", headers=AUTH, json={"vault_path": str(first)})
        p = ticket(c)
        c.put("/settings", headers=AUTH, json={"vault_path": str(second)})
        assert save(c, p).status_code == 409
        p = ticket(c)
        with app.state.jarvis.lock:
            app.state.jarvis.conn.execute("update current_affairs_entry set title='Changed headline'")
        assert save(c, p).status_code == 409
        assert not list(first.iterdir()) and not list(second.iterdir())


def test_injection_and_secret_refusal_and_bounded_month(tmp_path):
    app = offline_app(tmp_path)
    with TestClient(app) as c:
        seed(app, 1)
        state = app.state.jarvis
        with state.lock:
            state.conn.execute(
                "update current_affairs_entry set title=?",
                ("![[embed]]\n# Header <img src=x> `run` [bad](https://evil.invalid)",),
            )
        p = ticket(c)
        assert (
            "![[embed]]" not in p["markdown"]
            and "\n# Header" not in p["markdown"]
            and re.search(r"(?<!\\)<img", p["markdown"]) is None
        )
        assert "\\!\\[\\[embed\\]\\]" in p["markdown"] and "\\<img" in p["markdown"]
        with state.lock:
            state.conn.execute(
                "update current_affairs_entry set title=?", ("sk-synthetic-test-only-secret-123456",)
            )
            state.secrets.set("test-only", "sk-synthetic-test-only-secret-123456")
        leaked = c.get(PATH, headers=AUTH, params={"month": MONTH})
        assert leaked.status_code == 409 and "sk-synthetic-test-only" not in leaked.text
        with state.lock:
            state.conn.execute("delete from current_affairs_entry")
        seed(app, 1001)
        over = c.get(PATH, headers=AUTH, params={"month": MONTH})
        assert over.status_code == 409 and "markdown" not in over.json()


def test_owner_note_excluded_and_expired_capability_refuses(tmp_path, monkeypatch):
    from datetime import date

    from jarvis.current_affairs import monthly_compilation, tracker
    from tests.test_current_affairs_tracker import NOTE
    from tests.test_current_affairs_tracker import save as save_tracker
    from tests.test_current_affairs_tracker import seed as seed_tracker

    monkeypatch.setattr(tracker, "today_ist", lambda: date(2027, 1, 2))
    app = offline_app(tmp_path)
    with TestClient(app) as c:
        seed_tracker(c)
        changed = save_tracker(c)
        assert changed.status_code == 200, changed.text
        p = ticket(c)
        assert "Owner category: bill" in p["markdown"] and NOTE not in p["markdown"]
        vault = tmp_path / "vault"
        vault.mkdir()
        assert c.put("/settings", headers=AUTH, json={"vault_path": str(vault)}).status_code == 200
        monkeypatch.setattr(monthly_compilation, "TTL_SECONDS", 0)
        p = ticket(c)
        assert save(c, p).status_code == 409 and not list(vault.iterdir())


def test_percent_encoded_and_nonpublic_query_metadata_never_reaches_preview_or_vault(tmp_path):
    from urllib.parse import quote

    app = offline_app(tmp_path)
    with TestClient(app) as c:
        seed(app, 1)
        state = app.state.jarvis
        vault = tmp_path / "vault"
        vault.mkdir()
        assert c.put("/settings", headers=AUTH, json={"vault_path": str(vault)}).status_code == 200
        base = "https://www.pib.gov.in/PressReleasePage.aspx"

        def change(query):
            with state.lock:
                state.conn.execute("update current_affairs_entry set url=?", (f"{base}?{query}",))

        change("PRID=9000000&reg=1&lang=2")
        valid = ticket(c)
        assert f"{base}?PRID=9000000&reg=1&lang=2" in valid["markdown"]
        secret = "sk-synthetic-public-query-test-only-987654"
        with state.lock:
            state.secrets.set("fixture-only", secret)
        # Encode every ASCII byte to ensure raw secret matching cannot catch it.
        encoded = "".join(f"%{ord(char):02X}" for char in secret)
        double = quote(encoded, safe="")
        for query in (
            f"PRID=9000000&ref={encoded}",
            f"PRID=9000000&ref={double}",
            f"PRID={encoded}",
            "PRID=9000000&ref=1234",
            "PRID=9000000&PRID=9999999",
            "PRID=9000000&lang=%2532",
            "PRID=9000000&%72eg=1",
            "PRID=9000000#not-public-query",
        ):
            change(query)
            # One unsafe URL is withheld; it no longer rejects the whole month.
            preview = ticket(c)
            assert preview["total"] == 1 and preview["urls_withheld"] == 1
            assert secret not in preview["markdown"]
            assert encoded not in preview["markdown"] and double not in preview["markdown"]
            assert query not in preview["markdown"]
            assert "Source URL withheld" in preview["markdown"]
            assert save(c, valid).status_code == 409
            assert not list(vault.iterdir())
        change("PRID=9000000&reg=1&lang=2")
        fresh = ticket(c)
        assert save(c, fresh).status_code == 201
        assert (vault / fresh["filename"]).read_bytes() == fresh["markdown"].encode()


def test_one_unsafe_url_withheld_not_whole_month(tmp_path):
    app = offline_app(tmp_path)
    with TestClient(app) as c:
        seed(app, 2)
        state = app.state.jarvis
        vault = tmp_path / "vault"
        vault.mkdir()
        assert c.put("/settings", headers=AUTH, json={"vault_path": str(vault)}).status_code == 200
        with state.lock:
            state.conn.execute(
                "update current_affairs_entry set url=? where title like '%0001'",
                ("https://www.pib.gov.in/PressReleasePage.aspx?PRID=9000001&ref=private-token",),
            )
            state.conn.execute(
                "insert into syllabus_node(id,title,kind,sort_order) values(?,?,'topic',0)",
                ("m86-node", "Polity | Governance #1 [[x]]"),
            )
            state.conn.execute(
                "insert into link(src_type,src_id,dst_type,dst_id,kind) values (?,?,?,?,?)",
                (
                    "current_affairs",
                    f"{SOURCE}:https://pib.gov.in/PressReleasePage.aspx?PRID=9000000",
                    "node",
                    "m86-node",
                    "owner-related",
                ),
            )
        p = ticket(c)
        assert p["total"] == 2 and p["urls_withheld"] == 1
        assert p["markdown"].count("Fictional compiled headline ") == 2
        assert "https://www.pib.gov.in/PressReleasePage.aspx?PRID=9000000" in p["markdown"]
        assert "private-token" not in p["markdown"] and "ref=" not in p["markdown"]
        assert "Source URL withheld" in p["markdown"]
        # Obsidian frontmatter + sanitized syllabus wikilink (no embed/pipe/heading injection).
        assert p["markdown"].startswith("---\n")
        assert "type: monthly-current-affairs" in p["markdown"]
        assert f"month: {MONTH}" in p["markdown"] and "urls_withheld: 1" in p["markdown"]
        assert "[[Polity Governance 1 x]]" in p["markdown"]
        assert "![[" not in p["markdown"]
        assert save(c, p).status_code == 201
        saved = (vault / p["filename"]).read_text(encoding="utf-8")
        assert saved == p["markdown"] and "private-token" not in saved


def test_per_source_url_grammar_allows_known_sources_and_withholds_tracking(tmp_path):
    app = offline_app(tmp_path)
    rows = [
        ("prs-bills", "https://prsindia.org/billtrack/the-fictional-bill-2027"),
        (
            "rbi-press-releases",
            "https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=12345",
        ),
        ("down-to-earth", "https://www.downtoearth.org.in/news/fictional-climate-story-123"),
        ("prs-bills", "https://prsindia.org/billtrack/other-bill?utm_source=private"),
    ]
    with TestClient(app) as c:
        state = app.state.jarvis
        with state.lock:
            state.conn.executemany(
                "insert into current_affairs_entry values (?,?,?,?,?)",
                [
                    (source, url, url, f"Fictional {source} headline {i}", "2027-01-02T06:00:00+00:00")
                    for i, (source, url) in enumerate(rows)
                ],
            )
        p = ticket(c)
        assert p["total"] == 4 and p["urls_withheld"] == 1
        for _source, url in rows[:3]:
            assert url in p["markdown"]
        assert "utm_source" not in p["markdown"] and "other-bill" not in p["markdown"]
        assert p["markdown"].count("Fictional ") == 4


def test_over_limit_query_fields_withheld_not_whole_month(tmp_path):
    # Regression (H10): parse_qsl(max_num_fields=len(allowed)) raises ValueError
    # when a numeric query has more fields than the source grammar allows
    # (PIB allows 3, RBI 1); that must withhold the URL, not reject the month.
    app = offline_app(tmp_path)
    rows = [
        (SOURCE, "https://www.pib.gov.in/PressReleasePage.aspx?PRID=9000000&reg=1&lang=2"),
        (SOURCE, "https://www.pib.gov.in/PressReleasePage.aspx?PRID=9000001&reg=1&lang=2&extra=3"),
        ("rbi-press-releases", "https://www.rbi.org.in/Scripts/BS_PressReleaseDisplay.aspx?prid=1&prid=2"),
    ]
    with TestClient(app) as c:
        state = app.state.jarvis
        with state.lock:
            state.conn.executemany(
                "insert into current_affairs_entry values (?,?,?,?,?)",
                [
                    (source, url, url, f"Fictional overlimit headline {i}", "2027-01-02T06:00:00+00:00")
                    for i, (source, url) in enumerate(rows)
                ],
            )
        p = ticket(c)
        assert p["total"] == 3 and p["urls_withheld"] == 2
        assert rows[0][1] in p["markdown"]
        assert "extra=3" not in p["markdown"] and "prid=1" not in p["markdown"]
        assert p["markdown"].count("Fictional overlimit headline ") == 3
        assert p["markdown"].count("Source URL withheld") == 2


def test_unknown_source_at_compilation_withholds_url(tmp_path, monkeypatch):
    # Regression (H10): sources[item.source_id] raised KeyError if the registry
    # no longer held an entry's source at compilation time; withhold instead.
    from datetime import date

    from jarvis.current_affairs import monthly, monthly_compilation

    app = offline_app(tmp_path)
    with TestClient(app):
        seed(app, 1)
        state = app.state.jarvis
        entry = monthly.MonthlyEntry(
            source_id="removed-source",
            source_name="Removed Source",
            title="Fictional unknown source headline",
            url="https://example.invalid/removed-source-story",
            published_at="2027-01-02T06:00:00+00:00",
            publication_date_ist=date(2027, 1, 2),
            provenance="owner_supplied_snapshot",
            category=None,
            syllabus_links=[],
        )
        monkeypatch.setattr(
            monthly_compilation.monthly,
            "review",
            lambda *args: monthly.MonthlyOut(
                month=MONTH,
                total=1,
                items=[entry],
                has_more=False,
                page=1,
                limit=1000,
                position_start=1,
                position_end=1,
                markdown="",
            ),
        )
        with state.lock:
            snap = monthly_compilation.snapshot(
                state.conn, state.current_affairs_sources, MONTH, state.secrets.values
            )
        assert snap.total == 1 and snap.urls_withheld == 1
        assert "Fictional unknown source headline" in snap.markdown
        assert "example.invalid" not in snap.markdown
        assert "Source URL withheld" in snap.markdown
