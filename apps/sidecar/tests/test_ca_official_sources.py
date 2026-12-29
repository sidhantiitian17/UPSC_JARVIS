"""M8.1 official sources + M8.3 newspaper mode: fake pages only, no live site is contacted."""

import httpx
import pytest

from jarvis.current_affairs import fetcher, reading
from jarvis.current_affairs.feeds import load_sources, parse_listing

NEW = {
    "niti-aayog": "https://www.niti.gov.in/all-whats-new",
    "isro": "https://www.isro.gov.in/Archives.html",
    "moefcc": "https://moef.gov.in/",
    "dst": "https://dst.gov.in/press-release/all",
    "law-commission": "https://lawcommissionofindia.nic.in/notice-category/whats-new/",
    "supreme-court": "https://www.sci.gov.in/all-updates/",
    "economic-survey": "https://www.indiabudget.gov.in/economicsurvey/",
    "union-budget": "https://www.indiabudget.gov.in/",
}
LISTING = b"""<html><body><table>
<tr><td>24 Dec 2026</td><td><a href="/news/fictional-mission">Fictional Mission &amp; Report</a>
<p>Publisher summary that must never be stored.</p></td></tr>
<tr><td><a href="https://evil.example/news/x">25 Dec 2026 Evil</a></td></tr>
<tr><td><a href="/news/undated">Undated fictional item</a></td></tr>
<tr><td>26/12/2026</td><td><a href="/news/second">Second fictional item</a></td></tr>
</table><script>steal()</script></body></html>"""


def test_new_official_sources_default_off_headline_only_and_approved_exactly():
    sources = load_sources()
    for ident, url in NEW.items():
        source = sources[ident]
        assert source.kind == "page" and source.enabled is False and source.headline_only is True
        assert str(source.feed_url) == url and source.copyright_url is not None
        assert fetcher.APPROVED[ident] == url
        assert "Headline, date and official link only" in source.licence_note
    # PIB pin: Lang and Regid never drift.
    assert fetcher.APPROVED["pib-press-releases"] == (
        "https://pib.gov.in/RssMain.aspx?ModId=6&Lang=1&Regid=1"
    )
    assert str(sources["pib-press-releases"].copyright_url) == (
        "https://archive.pib.gov.in/newsite/terms.aspx"
    )
    # MEA is skipped, clearly, in the app-facing note; the dead RSS page is gone.
    mea = sources["mea"]
    assert mea.kind == "manual" and "mea" not in fetcher.APPROVED
    assert "Not checked automatically" in mea.licence_note
    assert "rss-feeds" not in str(mea.catalogue_url)
    # DST wrong-domain sitemap is never a target.
    assert "sitemap" not in str(sources["dst"].feed_url)
    # Cadence: annual documents yearly, Law Commission weekly, news listings daily.
    assert sources["economic-survey"].check_every_days == 365
    assert sources["union-budget"].check_every_days == 365
    assert sources["law-commission"].check_every_days == 7
    assert sources["isro"].check_every_days == 1


def test_listing_parser_keeps_headline_date_link_and_no_summary():
    source = load_sources()["isro"]
    entries, skipped = parse_listing(LISTING, source)
    assert [(e.title, e.url) for e in entries] == [
        ("Fictional Mission & Report", "https://www.isro.gov.in/news/fictional-mission"),
        ("Second fictional item", "https://www.isro.gov.in/news/second"),
    ]
    # Listing date only, at IST midnight; undated and off-host links are skipped, never dated by guess.
    assert entries[0].published_at == "2026-12-23T18:30:00+00:00"
    assert entries[1].published_at == "2026-12-25T18:30:00+00:00"
    assert all(e.summary is None for e in entries)
    assert skipped >= 2


def test_annual_listing_uses_edition_year_not_a_guessed_day():
    source = load_sources()["economic-survey"]
    page = b"""<h1>Economic Survey 2025-2026</h1>
    <a href="/economicsurvey/doc/echapter.pdf">Chapter 1: Fictional Outlook</a>
    <a href="/economicsurvey/doc/echapter2.pdf">Chapter 2: Fictional Growth</a>"""
    entries, _ = parse_listing(page, source)
    assert len(entries) == 2
    assert all(e.published_at.startswith("2025-12-31T18:30") for e in entries)  # 1 Jan 2026 IST
    assert all("2025-2026" in e.title for e in entries)


def _fetcher(pages):
    def handle(request):
        host = request.headers["host"]
        url = f"https://{host}{request.url.raw_path.decode()}"
        status, body = pages.get(url, (404, ""))
        return httpx.Response(status, stream=httpx.ByteStream(body.encode()))

    return fetcher.Fetcher(
        transport=httpx.MockTransport(handle),
        resolver=lambda host: ["203.0.114.7"],
        sleep=lambda _: None,
    )


def test_missing_robots_is_no_restriction_but_403_and_captcha_stop():
    source = load_sources()["isro"]
    ok = _fetcher({"https://www.isro.gov.in/Archives.html": (200, "<html></html>")})
    assert ok.get(source, None, None).body == b"<html></html>"  # robots 404 = no rules served
    blocked = _fetcher(
        {
            "https://www.isro.gov.in/robots.txt": (403, "blocked"),
            "https://www.isro.gov.in/Archives.html": (200, "<html></html>"),
        }
    )
    with pytest.raises(fetcher.FetchError) as caught:
        blocked.get(source, None, None)
    assert caught.value.wait is not None and not caught.value.retry  # back off, never evade
    captcha = _fetcher(
        {
            "https://www.isro.gov.in/robots.txt": (200, "User-agent: *\nAllow: /"),
            "https://www.isro.gov.in/Archives.html": (
                200,
                "<html><title>Verify you are human</title>captcha</html>",
            ),
        }
    )
    with pytest.raises(fetcher.FetchError, match="CAPTCHA"):
        captcha.get(source, None, None)


def test_newspaper_mode_caps_at_fifteen():
    assert reading._MAX_ENTRIES == 15
    assert reading._WINDOW_MS == 35 * 60 * 1000
