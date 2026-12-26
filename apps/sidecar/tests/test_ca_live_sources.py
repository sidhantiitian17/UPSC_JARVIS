"""Live current-affairs checks against synthetic publishers; no test opens a socket."""

from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient

from jarvis.app import create_app
from jarvis.current_affairs import fetcher
from jarvis.current_affairs.feeds import FeedError, load_sources, parse_links
from jarvis.llm import policy

TOKEN = "t" * 32
H = {"Authorization": f"Bearer {TOKEN}"}
BASE = "/current-affairs"
PIB, RBI, PRS, UPSC = "pib-press-releases", "rbi-press-releases", "prs-bills", "upsc-whats-new"
PIB_LINK = "https://www.pib.gov.in/PressReleasePage.aspx?PRID=9990001"
RSS = (
    '<rss version="2.0"><channel><item><title>Fictional Water Bill, 2026 introduced</title>'
    f"<link>{PIB_LINK}</link><pubDate>Wed, 23 Dec 2026 10:00:00 +0530</pubDate>"
    "<description>&lt;p&gt;Short &lt;b&gt;publisher&lt;/b&gt; note.&lt;/p&gt;"
    "&lt;script&gt;x()&lt;/script&gt;</description>"
    "</item></channel></rss>"
)
RBI_RSS = RSS.replace(PIB_LINK, "https://www.rbi.org.in/scripts/BS_PressReleaseDisplay.aspx?prid=1").replace(
    "Fictional Water Bill, 2026 introduced", "Fictional rate note"
)
PRS_HTML = """<html><body><a href="/billtrack">All</a>
<a href="/billtrack/the-fictional-rivers-bill-2026">The Fictional Rivers Bill, 2026</a>
<a href="/billtrack/the-fictional-rivers-bill-2026"><img></a>
<a href="https://evil.example/billtrack/the-bad-bill-2026">The Bad Bill, 2026</a>
<a href="/billtrack/field_bill_category/all">All Bill 2026</a></body></html>"""
UPSC_HTML = """<a href="/whats-new/Fictional%20Services%20Examination%2C%202027/Exam%20Notification">Read</a>
<a href="/whats-new/Fictional%20Services%20Examination%2C%202027/e-Admit%20Card">Read</a>
<a href="/whats-new">What's New</a>"""


class Web:
    """A fake internet: routes by host and path, and a resolver that can lie."""

    def __init__(self):
        self.pages, self.calls, self.dns, self.sleeps = {}, [], {}, []

    def put(self, url, body="", status=200, **headers):
        self.pages[url] = lambda _req: httpx.Response(
            status,
            # An unread stream, as from a socket; `content=` would arrive already consumed.
            stream=httpx.ByteStream(body.encode() if isinstance(body, str) else body),
            headers={k.replace("_", "-"): v for k, v in headers.items()},
        )

    def handle(self, request):
        host = request.headers["host"]
        assert request.extensions["sni_hostname"] == host
        assert request.url.host in self.resolve(host)  # connected to the checked address, not a new lookup
        url = f"https://{host}{request.url.raw_path.decode()}"
        self.calls.append(url)
        page = self.pages.get(url)
        if page is None:
            return httpx.Response(404)
        return page(request)

    def resolve(self, host):
        return self.dns.get(host, ["203.0.114.7"])

    def build(self):
        return fetcher.Fetcher(
            transport=httpx.MockTransport(self.handle), resolver=self.resolve, sleep=self.sleeps.append
        )


@pytest.fixture
def web():
    net = Web()
    for host in ("pib.gov.in", "www.pib.gov.in", "rbi.org.in", "prsindia.org", "www.upsc.gov.in"):
        net.put(f"https://{host}/robots.txt", "User-agent: *\nAllow: /")
    net.put("https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1", RSS, etag='"v1"')
    net.put("https://rbi.org.in/pressreleases_rss.xml", RBI_RSS)
    net.put("https://prsindia.org/billtrack/field_bill_category/all", PRS_HTML)
    net.put("https://www.upsc.gov.in/whats-new", UPSC_HTML)
    return net


@pytest.fixture
def setup(tmp_path, monkeypatch, web):
    monkeypatch.setattr(fetcher, "APPROVED", {k: str(v.feed_url) for k, v in load_sources().items()})
    now = [datetime(2026, 12, 24, 10, tzinfo=UTC)]
    monkeypatch.setattr("jarvis.routers.current_affairs.notice_time", lambda: now[0])
    monkeypatch.setattr("jarvis.routers.current_affairs.make_fetcher", web.build)
    app = create_app(TOKEN, data_dir=tmp_path, provider_builder=lambda *_: {})
    with TestClient(app, headers=H) as client:
        yield client, app.state.jarvis, now, tmp_path


def turn_on(c, source, confirm=True, enabled=True):
    return c.put(f"{BASE}/sources/{source}/live", json={"enabled": enabled, "terms_read": confirm})


def fetch(c, source=None):
    result = c.post(f"{BASE}/fetch", json={"source_id": source, "opt_in": True})
    assert result.status_code == 200, result.text
    return {row["id"]: row["live"] for row in result.json()["sources"]}


def digest(c):
    return c.get(f"{BASE}/digest").json()["items"]


def test_shipped_registry_is_off_covers_the_plan_and_admits_unknowns():
    sources = load_sources()
    assert set(sources) >= {
        PIB, PRS, RBI, UPSC, "isro", "dst", "moefcc", "mea", "niti-aayog", "law-commission",
        "supreme-court", "down-to-earth", "the-hindu", "indian-express", "sansad-tv", "yojana-kurukshetra",
    }  # fmt: skip
    for source in sources.values():
        assert source.enabled is False and source.licence_note
        if source.kind == "manual":
            assert source.feed_url is None
        else:
            assert source.copyright_url is not None and source.feed_url.host in source.fetch_hosts


@pytest.mark.parametrize(
    "change",
    [
        {"enabled": True},
        {"copyright_url": None},
        {"fetch_hosts": ["other.example"]},
        {"feed_url": "http://pib.gov.in/x"},
        {"feed_url": "https://pib.gov.in:8443/x"},
        {"kind": "manual"},
    ],
)
def test_registry_rejects_unsafe_entries(tmp_path: Path, change):
    import yaml

    row = {
        "id": "a", "name": "A", "feed_url": "https://pib.gov.in/x", "catalogue_url": "https://pib.gov.in/",
        "copyright_url": "https://pib.gov.in/t", "article_hosts": ["pib.gov.in"], "article_paths": ["/a"],
    }  # fmt: skip
    path = tmp_path / "s.yaml"
    path.write_text(yaml.safe_dump({"sources": [row]}), encoding="utf-8")
    assert load_sources(path)["a"].fetch_hosts == ("pib.gov.in",)
    path.write_text(yaml.safe_dump({"sources": [{**row, **change}]}), encoding="utf-8")
    with pytest.raises(ValueError):
        load_sources(path)


def test_nothing_is_contacted_until_terms_are_confirmed(setup, web):
    c, state, _, _ = setup
    fetch(c)
    fetch(c, PIB)
    assert web.calls == []
    assert c.get(f"{BASE}/sources").json()["live_fetch_enabled"] is False
    assert turn_on(c, PIB, confirm=False).status_code == 422
    assert turn_on(c, "mea").status_code == 422
    assert turn_on(c, "unknown").status_code == 404
    assert web.calls == []
    result = turn_on(c, PIB)
    assert result.status_code == 200 and result.json()["live_fetch_enabled"] is True
    assert web.calls == []  # turning on is not a check
    live = fetch(c)
    assert live[PIB]["new_items"] == 1 and live[PIB]["error"] is None and live[PIB]["last_success"]
    assert live[RBI]["enabled"] is False and all("pib.gov.in" in call for call in web.calls)
    assert web.calls[0] == "https://pib.gov.in/robots.txt"
    row = digest(c)[0]
    assert row["provenance"] == "publisher_feed" and row["summary"] == "Short publisher note."
    assert turn_on(c, PIB, confirm=False, enabled=False).status_code == 200
    count = len(web.calls)
    fetch(c)
    assert len(web.calls) == count


def test_etag_manual_cooldown_and_no_automatic_check(setup, web):
    c, _, now, _ = setup
    turn_on(c, PIB)
    fetch(c)
    count = len(web.calls)
    fetch(c)  # moments later
    assert len(web.calls) == count

    seen = []

    def conditional(request):
        seen.append(request.headers.get("if-none-match"))
        return httpx.Response(304)

    web.pages["https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1"] = conditional
    now[0] += timedelta(hours=23)
    assert len(web.calls) == count
    now[0] += timedelta(hours=2)
    assert not seen
    live = fetch(c)[PIB]
    assert seen == ['"v1"'] and live["error"] is None and live["new_items"] == 0
    assert live["last_success"].startswith("2026-12-25")


def test_one_broken_source_does_not_block_others_and_backs_off(setup, web):
    c, _, now, _ = setup
    web.put("https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1", "oops", status=503)
    turn_on(c, PIB)
    turn_on(c, RBI)
    live = fetch(c)
    assert live[RBI]["new_items"] == 1 and live[RBI]["error"] is None
    assert "503" in live[PIB]["error"] and live[PIB]["last_success"] is None
    assert web.sleeps == [1, 2]
    first = datetime.fromisoformat(live[PIB]["next_check"]) - now[0]
    now[0] += timedelta(hours=2)
    live = fetch(c)
    assert datetime.fromisoformat(live[PIB]["next_check"]) - now[0] > first
    assert live[RBI]["last_success"]


def test_retry_after_is_respected_even_for_a_manual_check(setup, web):
    c, _, now, _ = setup
    web.put("https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1", "", status=429, retry_after="7200")
    turn_on(c, PIB)
    fetch(c)
    assert web.sleeps == []
    count = len(web.calls)
    now[0] += timedelta(hours=1)
    fetch(c)
    assert len(web.calls) == count
    now[0] += timedelta(hours=1, minutes=1)
    fetch(c)
    assert len(web.calls) > count


@pytest.mark.parametrize(
    ("robots", "allowed"),
    [
        ("User-agent: *\nDisallow: /", False),
        ("<html>not robots</html>", False),
        ("User-agent: *\nDisallow: /*.aspx", False),
        ("User-agent: other\nDisallow: /", True),
        ("User-agent: *\nDisallow: /\nAllow: /RssMain.aspx", True),
        ("User-agent: *\nDisallow: /\n\nUser-agent: upsc-jarvis\nDisallow: /private", True),
        ("User-agent: a\nUser-agent: *\nDisallow: /Rss", False),
        ("User-agent: *\nDisallow:", True),
    ],
)
def test_robots_rules(setup, web, robots, allowed):
    c, *_ = setup
    web.put("https://pib.gov.in/robots.txt", robots)
    turn_on(c, PIB)
    live = fetch(c)[PIB]
    assert (live["error"] is None) is allowed
    if not allowed:
        assert "robots.txt" in live["error"] and web.calls == ["https://pib.gov.in/robots.txt"]


@pytest.mark.parametrize("status", [401, 403, 500])  # 404/410: no robots served, no restriction
def test_unreadable_robots_stops_the_check(setup, web, status):
    c, *_ = setup
    web.put("https://pib.gov.in/robots.txt", "", status=status)
    turn_on(c, PIB)
    assert "robots.txt" in fetch(c)[PIB]["error"]
    assert not any("RssMain" in call for call in web.calls)


@pytest.mark.parametrize(
    "location",
    [
        "http://pib.gov.in/feed",
        "https://evil.example/feed",
        "https://pib.gov.in:8443/feed",
        "https://user:pw@pib.gov.in/feed",
        "https://pib.gov.in.evil.example/feed",
        "//127.0.0.1/feed",
    ],
)
def test_redirects_outside_the_allowlist_are_refused(setup, web, location):
    c, *_ = setup
    web.put("https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1", "", status=302, location=location)
    turn_on(c, PIB)
    assert "allowed" in fetch(c)[PIB]["error"]
    assert digest(c) == [] and not any("/feed" in call for call in web.calls)


def test_allowed_redirect_is_followed_but_loops_stop(setup, web):
    c, _, now, _ = setup
    feed = "https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1"
    web.put(feed, "", status=301, location="https://www.pib.gov.in/feed")
    web.put("https://www.pib.gov.in/feed", RSS)
    turn_on(c, PIB)
    assert fetch(c)[PIB]["new_items"] == 1
    assert "https://www.pib.gov.in/robots.txt" in web.calls
    web.put("https://www.pib.gov.in/feed", "", status=302, location=feed)
    now[0] += timedelta(hours=2)
    assert "redirect" in fetch(c)[PIB]["error"]


@pytest.mark.parametrize(
    "address",
    ["127.0.0.1", "10.0.0.8", "169.254.169.254", "::1", "fd00::1", "::ffff:192.168.1.1", "64:ff9b::a00:1",
     "2002:a00:1::", "224.0.0.1", "0.0.0.0", "100.64.0.1"],
)  # fmt: skip
def test_private_addresses_are_refused_even_beside_a_public_one(setup, web, address):
    c, *_ = setup
    web.dns["pib.gov.in"] = ["203.0.114.7", address]
    turn_on(c, PIB)
    assert "private" in fetch(c)[PIB]["error"]
    assert web.calls == []


def test_size_encoding_and_time_limits(web, monkeypatch):
    source = load_sources()[PIB]
    feed = str(source.feed_url)
    web.put(feed, "x" * (512 * 1024 + 1))
    with pytest.raises(fetcher.FetchError, match="large"):
        web.build().get(source, None, None)
    web.put(feed, b"\x1f\x8b", content_encoding="gzip")
    with pytest.raises(fetcher.FetchError, match="compressed"):
        web.build().get(source, None, None)
    web.put(feed, RSS)
    ticks = iter(range(0, 10_000, 15))
    slow = fetcher.Fetcher(
        transport=httpx.MockTransport(web.handle), resolver=web.resolve, sleep=lambda _s: None,
        clock=lambda: next(ticks),
    )  # fmt: skip
    with pytest.raises(fetcher.FetchError, match="long"):
        slow.get(source, None, None)


def test_feed_without_usable_items_says_so(setup, web):
    c, *_ = setup
    web.put("https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1", RSS.replace("+0530", ""))
    turn_on(c, PIB)
    live = fetch(c)[PIB]
    assert live["error"] and live["skipped"] == 1 and digest(c) == []


def test_bill_suggestions_wait_for_the_owner(setup, web):
    c, _, now, _ = setup
    path = f"{BASE}/tracker/bill/suggestions"
    turn_on(c, PRS)
    fetch(c)
    items = c.get(path).json()["items"]
    assert [i["title"] for i in items] == ["The Fictional Rivers Bill, 2026"]
    assert c.get(f"{BASE}/tracker/bill").json()["items"] == [] and digest(c) == []
    ident = items[0]["id"]
    assert c.post(f"{path}/{ident}", json={"action": "add", "confirm": False}).status_code == 422
    assert c.get(f"{BASE}/tracker/bill").json()["items"] == []
    added = c.post(f"{path}/{ident}", json={"action": "add", "confirm": True})
    assert added.status_code == 200 and added.json()["items"] == []
    saved = c.get(f"{BASE}/tracker/bill").json()["items"][0]
    assert saved["bill"] == {
        "name": "The Fictional Rivers Bill, 2026", "year": 2026,
        "house": None, "stage": None, "checked_on": None,
    }  # fmt: skip
    assert "first seen" in saved["title"] and saved["url"].startswith("https://prsindia.org/billtrack/")
    assert c.post(f"{path}/{ident}", json={"action": "add", "confirm": True}).status_code == 404
    now[0] += timedelta(hours=2)
    fetch(c)
    assert c.get(path).json()["items"] == []


def prs_rows(status):
    return f"""<table><tr><th>Bill</th><th>Introduced in</th><th>Introduced on</th><th>Status</th></tr>
<tr><td><a href="/billtrack/the-fictional-rivers-bill-2026">The Fictional Rivers Bill, 2026</a></td>
<td>Lok Sabha</td><td>01 Dec 2026</td><td>{status}<script>Passed</script></td></tr>
<tr><td><a href="/billtrack/the-fictional-roads-bill-2026">The Fictional Roads Bill, 2026</a></td>
<td>Rajya Sabha</td><td>02 Dec 2026</td><td>Pending</td></tr></table>"""


def test_prs_row_context_is_only_an_unconfirmed_candidate(setup, web):
    c, *_ = setup
    path = f"{BASE}/tracker/bill/suggestions"
    web.put("https://prsindia.org/billtrack/field_bill_category/all", prs_rows("Introduced"))
    turn_on(c, PRS)
    fetch(c)
    items = c.get(path).json()["items"]
    assert [i["title"] for i in items] == [
        "The Fictional Rivers Bill, 2026",
        "The Fictional Roads Bill, 2026",
    ]
    rivers = items[0]
    assert rivers["row_context"] == "Lok Sabha | 01 Dec 2026 | Introduced"
    assert rivers["house_candidate"] == "Lok Sabha"
    assert rivers["status_candidate"] == "Introduced"
    assert rivers["confirmation"] == "unconfirmed"
    assert "Rajya" not in rivers["row_context"] and "Passed" not in rivers["row_context"]
    assert items[1]["house_candidate"] == "Rajya Sabha" and items[1]["status_candidate"] == "Pending"
    assert c.post(f"{path}/{rivers['id']}", json={"action": "add", "confirm": True}).status_code == 200
    saved = c.get(f"{BASE}/tracker/bill").json()["items"][0]
    # Row words are candidates for the owner to check, never saved as house or stage.
    assert saved["bill"]["house"] is None and saved["bill"]["stage"] is None


def test_bill_status_change_is_an_unconfirmed_notice_not_an_update(setup, web):
    c, _, now, _ = setup
    path = f"{BASE}/tracker/bill/suggestions"
    url = "https://prsindia.org/billtrack/field_bill_category/all"
    web.put(url, prs_rows("Introduced"))
    turn_on(c, PRS)
    fetch(c)
    ident = c.get(path).json()["items"][0]["id"]
    assert c.post(f"{path}/{ident}", json={"action": "add", "confirm": True}).status_code == 200
    now[0] += timedelta(hours=2)
    fetch(c)
    assert c.get(path).json()["notices"] == []
    web.put(url, prs_rows("Passed by Lok Sabha"))
    now[0] += timedelta(hours=2)
    fetch(c)
    view = c.get(path).json()
    assert view["items"] != []  # the other row is still only a suggestion
    assert len(view["notices"]) == 1
    notice = view["notices"][0]
    assert notice["id"] == ident and notice["confirmation"] == "unconfirmed"
    assert notice["previous_status"] == "Introduced"
    assert notice["new_status"] == "Passed by Lok Sabha"
    assert "verified" not in str(notice).casefold()
    saved = c.get(f"{BASE}/tracker/bill").json()["items"][0]
    assert saved["bill"]["house"] is None and saved["bill"]["stage"] is None
    dismissed = c.post(f"{path}/{ident}", json={"action": "dismiss-notice", "confirm": True})
    assert dismissed.status_code == 200 and dismissed.json()["notices"] == []
    now[0] += timedelta(hours=2)
    fetch(c)
    assert c.get(path).json()["notices"] == []  # same words do not re-notify
    web.put(url, prs_rows("Assent reported"))
    now[0] += timedelta(hours=2)
    fetch(c)
    again = c.get(path).json()["notices"]
    assert [(n["previous_status"], n["new_status"]) for n in again] == [
        ("Passed by Lok Sabha", "Assent reported")
    ]


def test_dismissed_bill_status_change_stays_dismissed(setup, web):
    c, _, now, _ = setup
    path = f"{BASE}/tracker/bill/suggestions"
    url = "https://prsindia.org/billtrack/field_bill_category/all"
    web.put(url, prs_rows("Introduced"))
    turn_on(c, PRS)
    fetch(c)
    for item in c.get(path).json()["items"]:
        assert c.post(f"{path}/{item['id']}", json={"action": "dismiss", "confirm": True}).status_code == 200
    web.put(url, prs_rows("Passed by Lok Sabha"))
    now[0] += timedelta(hours=2)
    fetch(c)
    view = c.get(path).json()
    assert view["items"] == [] and view["notices"] == []


def test_dated_feed_headline_is_suggested_and_dismissal_sticks(setup):
    c, _, now, _ = setup
    path = f"{BASE}/tracker/bill/suggestions"
    turn_on(c, PIB)
    fetch(c)
    item = c.get(path).json()["items"][0]
    assert item["title"] == "Fictional Water Bill, 2026 introduced" and item["published_at"]
    assert c.post(f"{path}/{item['id']}", json={"action": "dismiss", "confirm": True}).status_code == 200
    now[0] += timedelta(hours=2)
    fetch(c)
    assert c.get(path).json()["items"] == []


def test_upsc_notices_stay_unconfirmed_until_opened(setup, web):
    c, _, now, _ = setup
    path = f"{BASE}/upsc-notices"
    turn_on(c, UPSC)
    fetch(c)
    view = c.get(path).json()
    assert view["live_fetch_enabled"] is True and view["items"] == []
    assert {(i["title"], i["kind"], i["status"]) for i in view["inbox"]} == {
        ("Fictional Services Examination, 2027 - Exam Notification", "notification", "unconfirmed"),
        ("Fictional Services Examination, 2027 - e-Admit Card", "admit-card", "unconfirmed"),
    }
    assert all("deadline_date" not in i for i in view["inbox"])
    ident = view["inbox"][0]["id"]
    opened = c.post(f"{path}/inbox/{ident}/opened").json()
    assert next(i for i in opened["inbox"] if i["id"] == ident)["status"] == "opened"
    assert opened["items"] == []
    assert c.post(f"{path}/inbox/{'0' * 64}/opened").status_code == 404
    now[0] += timedelta(hours=2)
    fetch(c)
    again = c.get(path).json()["inbox"]
    assert len(again) == 2 and next(i for i in again if i["id"] == ident)["status"] == "opened"
    xml = {**H, "Content-Type": "application/xml"}
    assert c.post(f"{BASE}/import/{UPSC}", headers=xml, content=RSS).status_code == 422


def test_privacy_clear_turns_everything_off_and_beats_a_running_check(setup, web):
    c, state, now, _ = setup
    for source in (PIB, PRS, UPSC):
        turn_on(c, source)
    fetch(c)
    assert next(
        r for r in c.get("/privacy/summary").json()["categories"] if r["id"] == "current_affairs"
    )["count"] > 1  # fmt: skip

    def clear_midway(_request):
        assert c.delete("/privacy/current_affairs?confirm=yes").status_code == 200
        return httpx.Response(200, content=RSS)

    web.pages["https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1"] = clear_midway
    now[0] += timedelta(hours=2)
    live = fetch(c, PIB)
    assert not any(row["enabled"] for row in live.values())
    assert digest(c) == [] and c.get(f"{BASE}/tracker/bill/suggestions").json()["items"] == []
    assert c.get(f"{BASE}/upsc-notices").json()["inbox"] == []
    keys = "('ca_live_fetch_v1','ca_fetched_items_v1','ca_bill_suggestions_v1','upsc_notice_inbox_v1')"
    assert state.conn.execute(f"select count(*) from setting where key in {keys}").fetchone()[0] == 0


def test_restored_backup_starts_with_sources_off(setup):
    from jarvis.study_backup import create_backup, restore_backup

    c, _, _, profile = setup
    turn_on(c, PIB)
    fetch(c)
    archive, target = profile / "live.zip", profile / "restored"
    target.mkdir()
    create_backup(profile / "jarvis.db", archive)
    restore_backup(archive, target / "jarvis.db")
    with TestClient(
        create_app(TOKEN, data_dir=target, provider_builder=lambda *_: {}), headers=H
    ) as restored:
        assert restored.get(f"{BASE}/sources").json()["live_fetch_enabled"] is False
        assert len(digest(restored)) == 1


def test_unreadable_saved_state_means_off(setup, web):
    c, state, *_ = setup
    turn_on(c, PIB)
    state.conn.execute("update setting set value_json='{\"broken\":' where key='ca_live_fetch_v1'")
    assert not any(row["enabled"] for row in fetch(c).values())
    assert web.calls == []


def test_page_links_are_bounded_and_need_the_launch_token(setup):
    c, *_ = setup
    source = load_sources()[PRS]
    with pytest.raises(FeedError):
        parse_links(b"x" * (2 * 1024 * 1024 + 1), source)
    many = "".join(f'<a href="/billtrack/the-x{i}-bill-2026">The X{i} Bill, 2026</a>' for i in range(400))
    assert len(parse_links(many.encode(), source)) == 250
    for method, path in (
        ("POST", "fetch"),
        ("PUT", f"sources/{PIB}/live"),
        ("GET", "tracker/bill/suggestions"),
    ):
        assert c.request(method, f"{BASE}/{path}", headers={"Authorization": ""}).status_code == 401


def test_exact_approval_and_revocation(setup, web):
    c, *_ = setup
    approved = fetcher.APPROVED.pop(PIB)
    assert turn_on(c, PIB).status_code == 422
    fetcher.APPROVED[PIB] = approved
    assert turn_on(c, PIB).status_code == 200
    fetcher.APPROVED[PIB] += "&changed"
    assert not fetch(c)[PIB]["enabled"]
    assert turn_on(c, PIB).status_code == 422
    assert not web.calls


def test_one_shot(setup, web):
    c, _, now, _ = setup
    turn_on(c, PIB)
    for body in ({}, {"opt_in": False}, {"opt_in": 1}):
        assert c.post(f"{BASE}/fetch", json=body).status_code == 422
    assert not web.calls
    assert fetch(c)[PIB]["new_items"] == 1
    now[0] += timedelta(days=2)
    web.calls.clear()
    assert c.post(f"{BASE}/fetch", json={}).status_code == 422
    assert not web.calls


def test_mixed_january_origins(setup, web, monkeypatch):
    c, _, now, _ = setup
    monkeypatch.setattr("jarvis.current_affairs.service.MAX_FETCHED", 1)
    url = str(load_sources()[PIB].feed_url)
    live = RSS.replace("Wed, 23 Dec 2026 10:00:00 +0530", "Thu, 31 Dec 2026 18:31:00 +0000")
    offline = live.replace("9990001", "9990002")
    web.put(url, live)
    turn_on(c, PIB)
    assert fetch(c)[PIB]["new_items"] == 1
    assert (
        c.post(f"{BASE}/import/{PIB}", content=offline, headers={"Content-Type": "application/xml"}).json()[
            "inserted"
        ]
        == 1
    )
    now[0] += timedelta(hours=2)
    web.put(url, offline)
    assert fetch(c)[PIB]["new_items"] == 0
    review = c.get(f"{BASE}/monthly?month=2027-01").json()
    for items in (review["items"], digest(c)):
        assert [item["provenance"] for item in items] == ["publisher_feed", "owner_supplied_snapshot"]
    assert review["items"][0]["publication_date_ist"] == "2027-01-01"
    compilation = c.get(f"{BASE}/monthly/compilation?month=2027-01").json()
    for result in (review, compilation):
        assert "Origin: Live feed" in result["markdown"]
        assert "Origin: Local snapshot" in result["markdown"]


def test_live_study_views(setup):
    from tests.test_current_affairs_places import pin
    from tests.test_current_affairs_tracker import save

    client, *_ = setup
    turn_on(client, PIB)
    assert fetch(client)[PIB]["new_items"] == 1
    base = "/current-affairs"
    item = client.get(f"{base}/digest").json()["items"][0]
    ref = {k: item[k] for k in ("source_id", "url")}
    place = pin(client, {**ref, "title": item["title"], "published_at": item["published_at"]}).json()
    brief = client.get(f"{base}/study-brief?day=2026-12-23").json()
    views = [
        place,
        client.get(f"{base}/places").json()["items"][0],
        brief["groups"][0]["items"][0],
        client.post(f"{base}/related", json=ref).json(),
        client.post(f"{base}/reading", json={}).json()["items"][0],
        save(client, **ref).json(),
    ]
    assert [view["provenance"] for view in views] == ["publisher_feed"] * len(views)


def test_the_owner_approved_publisher_addresses():
    """Approved 25 December 2026 (first five, then official listings). Each stays off until terms read."""
    approved = {
        "pib-press-releases": "https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1",
        "prs-bills": "https://prsindia.org/billtrack/field_bill_category/all",
        "rbi-press-releases": "https://rbi.org.in/pressreleases_rss.xml",
        "down-to-earth": "https://www.downtoearth.org.in/feed",
        "upsc-whats-new": "https://www.upsc.gov.in/whats-new",
        "niti-aayog": "https://www.niti.gov.in/all-whats-new",
        "isro": "https://www.isro.gov.in/Archives.html",
        "dst": "https://dst.gov.in/press-release/all",
        "moefcc": "https://moef.gov.in/",
        "law-commission": "https://lawcommissionofindia.nic.in/notice-category/whats-new/",
        "supreme-court": "https://www.sci.gov.in/all-updates/",
        "economic-survey": "https://www.indiabudget.gov.in/economicsurvey/",
        "union-budget": "https://www.indiabudget.gov.in/",
    }
    assert fetcher.APPROVED == approved
    configured = load_sources()
    for source_id, url in approved.items():
        assert str(configured[source_id].feed_url) == url
        assert configured[source_id].kind != "manual"


def test_invalid_stored_bill_row_does_not_wipe_decided_history(setup, web):
    import json

    c, state, now, _ = setup
    path = f"{BASE}/tracker/bill/suggestions"
    url = "https://prsindia.org/billtrack/field_bill_category/all"
    web.put(url, prs_rows("Introduced"))
    turn_on(c, PRS)
    fetch(c)
    for item in c.get(path).json()["items"]:
        assert c.post(f"{path}/{item['id']}", json={"action": "dismiss", "confirm": True}).status_code == 200
    # One damaged stored row beside the decided rows must not forget the decisions.
    row = state.conn.execute("select value_json from setting where key='ca_bill_suggestions_v1'").fetchone()
    stored = json.loads(row[0])
    stored["items"].append({"id": "not-a-digest", "row_context": "x" * 400})
    stored["notices"] = [{"id": "also-bad"}]
    state.conn.execute(
        "update setting set value_json=? where key='ca_bill_suggestions_v1'", (json.dumps(stored),)
    )
    state.conn.commit()
    now[0] += timedelta(hours=2)
    fetch(c)
    view = c.get(path).json()
    assert view["items"] == [] and view["notices"] == []


def test_long_bill_row_words_are_bounded_and_round_trip(setup, web):
    c, _, now, _ = setup
    path = f"{BASE}/tracker/bill/suggestions"
    url = "https://prsindia.org/billtrack/field_bill_category/all"
    house = "Lok Sabha " + "x" * 200
    status = "Introduced " + "y" * 200
    web.put(url, prs_rows(status).replace("<td>Lok Sabha</td>", f"<td>{house}</td>"))
    turn_on(c, PRS)
    fetch(c)
    items = c.get(path).json()["items"]
    rivers = next(i for i in items if "Rivers" in i["title"])
    assert len(rivers["house_candidate"]) <= 120
    assert len(rivers["status_candidate"]) <= 120
    assert len(rivers["row_context"]) <= 300
    # A later fetch updating the same row must not store a poison row that wipes the list.
    web.put(url, prs_rows("Passed " + "z" * 200).replace("<td>Lok Sabha</td>", f"<td>{house}</td>"))
    now[0] += timedelta(hours=2)
    fetch(c)
    again = c.get(path).json()
    assert {i["title"] for i in again["items"]} == {i["title"] for i in items}
    assert all(len(i["row_context"]) <= 300 for i in again["items"])


@pytest.mark.parametrize("stage", ["dns", "robots", "redirect", "retry", "retry-pause", "address-fallback"])
def test_offline_toggle_stops_the_next_publisher_dispatch(setup, web, stage):
    c, state, *_ = setup
    turn_on(c, PIB)
    feed = str(load_sources()[PIB].feed_url)
    robots = "https://pib.gov.in/robots.txt"

    def go_offline():
        with state.lock:
            policy.save(state.conn, policy.load(state.conn).model_copy(update={"offline": True}))

    def toggle_on_response(response):
        def handle(_request):
            go_offline()
            return response

        return handle

    if stage == "dns":

        def resolve(host):
            go_offline()
            return ["203.0.114.7"]

        web.resolve = resolve
        expected = []
    elif stage == "robots":
        web.pages[robots] = toggle_on_response(
            httpx.Response(200, stream=httpx.ByteStream(b"User-agent: *\nAllow: /"))
        )
        expected = [robots]
    elif stage == "redirect":
        web.pages[feed] = toggle_on_response(
            httpx.Response(302, headers={"location": "https://www.pib.gov.in/feed"})
        )
        expected = [robots, feed]
    elif stage == "retry":
        web.pages[feed] = toggle_on_response(httpx.Response(503))
        expected = [robots, feed]
    elif stage == "retry-pause":
        web.put(feed, status=503)

        class OfflinePause(list):
            def append(self, seconds):
                super().append(seconds)
                go_offline()

        web.sleeps = OfflinePause()
        expected = [robots, feed]
    else:
        web.dns["pib.gov.in"] = ["203.0.114.7", "203.0.114.8"]

        def fail_address(request):
            go_offline()
            raise httpx.ConnectError("Synthetic first address failure", request=request)

        web.pages[feed] = fail_address
        expected = [robots, feed]
    live = fetch(c, PIB)[PIB]
    assert web.calls == expected
    assert web.sleeps == ([1] if stage == "retry-pause" else [])
    assert state.ai_policy.offline() and "offline" in live["error"].lower()
    assert live["last_success"] is None and digest(c) == []


@pytest.mark.parametrize("kind", ["feed", "listing"])
def test_offline_during_parse_cannot_commit_downloaded_items(setup, web, monkeypatch, kind):
    c, state, *_ = setup
    if kind == "feed":
        ident, parser_name = PIB, "parse_snapshot"
    else:
        ident, parser_name = "isro", "parse_listing"
        web.put("https://www.isro.gov.in/robots.txt", "User-agent: *\nAllow: /")
        web.put(
            "https://www.isro.gov.in/Archives.html",
            '<table><tr><td>24 Dec 2026</td><td><a href="/news/fictional-mission">'
            "Fictional Mission</a></td></tr></table>",
        )
    parse = getattr(fetcher, parser_name)

    def parse_then_offline(*args):
        result = parse(*args)
        assert result[0], "The synthetic publisher must supply usable items."
        with state.lock:
            policy.save(state.conn, policy.load(state.conn).model_copy(update={"offline": True}))
        return result

    monkeypatch.setattr(fetcher, parser_name, parse_then_offline)
    turn_on(c, ident)
    live = fetch(c, ident)[ident]
    assert state.ai_policy.offline()
    assert live["last_success"] is None and live["new_items"] == 0
    assert "offline" in live["error"].lower()
    assert digest(c) == []
