"""Snapshots of pasted articles. Invented articles; every model is a script."""

import json

import pytest

from jarvis.llm import policy
from jarvis.privacy.service import delete_category
from tests.test_ca_daily_digest import DAY, H, Script, app, view  # noqa: F401 - app is a fixture

TITLE = "Fictional river board to spend Rs 90 crore on wells"
SECRET_END = "Zebra-striped umbrellas were on sale outside the hall."
TEXT = f"""{TITLE}

By Asha Verma

The Fictional River Board will spend Rs 90 crore on new wells in 14 districts.
The Central Ground Water Authority approved the plan on Monday. It does not cover Kerala.

Groundwater levels in these districts fell by 12 per cent in five years, the board said.

{SECRET_END}
"""
URL = "https://www.thehindu.com/news/national/article1.ece"


def paste(app, status=200, **change):  # noqa: F811
    body = {"day": DAY, "url": URL + "#top", "text": TEXT, **change}
    return app.call("POST", "/daily/pasted", body, status)


def everything(app):  # noqa: F811
    return "\n".join(app.conn.iterdump())


def test_paste_gives_the_same_snapshot_and_forgets_the_text(app):  # noqa: F811
    result = paste(app)
    (story,) = result["pasted"]
    assert (result["day"], result["notice"], result["stories"]) == (DAY, None, [])
    assert (story["title"], story["url"], story["source_name"]) == (TITLE, URL, "The Hindu")
    card = story["snapshot"]
    assert card["topic"] == "Environment" and card["lines_by"] == "text"
    assert 1 <= len(card["lines"]) <= 3 and all(line["quote"] in TEXT for line in card["lines"])
    assert not any("By Asha" in line["text"] for line in card["lines"])
    assert "Central Ground Water Authority" in [k["text"] for k in card["keywords"]]
    assert all(k["text"] in TEXT for k in card["keywords"])
    assert app.daily()["pasted"] == [story]
    assert "Zebra" not in everything(app)
    assert app.script.calls == []


def test_same_link_replaces_and_can_be_removed(app):  # noqa: F811
    paste(app)
    paste(app, url="https://economictimes.indiatimes.com/a/1.cms")
    again = paste(app, title="My own headline")["pasted"]
    assert [(s["title"], s["source_name"]) for s in again] == [
        ("My own headline", "The Hindu"),
        (TITLE, "The Economic Times"),
    ]
    left = app.call("DELETE", f"/daily/pasted/{DAY}/{again[0]['id']}")["pasted"]
    assert [s["source_name"] for s in left] == ["The Economic Times"]
    app.call("DELETE", f"/daily/pasted/{DAY}/{left[0]['id']}")
    assert app.daily()["day"] is None


@pytest.mark.parametrize(
    "change",
    [
        {"url": "http://www.thehindu.com/a"},
        {"url": "javascript:alert(1)"},
        {"url": "https://user:pw@www.thehindu.com/a"},
        {"url": "https://www.thehindu.com/a b"},
        {"url": "https://["},
        {"text": "One long line without any headline above it, pasted by accident."},
        {"text": "Headline\nToo short."},
        {"text": "x" * 40_001},
        {"day": "0001-01-01"},
    ],
)
def test_wrong_input_saves_nothing(app, change):  # noqa: F811
    paste(app, 422, **change)
    assert app.daily()["pasted"] == []


def test_look_alike_host_is_not_given_the_newspaper_name(app):  # noqa: F811
    (story,) = paste(app, url="https://www.thehindu.com.example.net/a")["pasted"]
    assert story["source_name"] == "thehindu.com.example.net"


def test_ai_is_asked_only_on_request_and_only_when_allowed(app):  # noqa: F811
    app.local_model()
    paste(app)  # not ticked: nothing is asked
    app.mode(mode="off")
    result = paste(app, use_ai=True)
    assert result["notice"] == policy.REASONS["off"]
    assert result["pasted"][0]["snapshot"]["lines_by"] == "text"
    assert app.script.calls == []


def test_offline_still_asks_the_local_model(app):  # noqa: F811
    app.local_model()
    quote = "The Fictional River Board will spend Rs 90 crore on new wells in 14 districts."
    app.script.replies = [{"stories": [view(lines=[("River board will spend Rs 90 crore.", quote)])]}]
    app.mode(mode="local", offline=True)
    result = paste(app, use_ai=True)
    assert result["notice"] is None
    assert result["pasted"][0]["snapshot"]["lines_by"] == "ai"
    assert len(app.script.calls) == 1


def test_offline_never_calls_the_router_or_gemini(app):  # noqa: F811
    # No local model is enabled; the router and Gemini are, with online consent.
    # Offline must still keep the pasted text on this computer.
    online = Script()
    online.name, online.kind = "gemini", "recurring_free"
    quote = "The Fictional River Board will spend Rs 90 crore on new wells in 14 districts."
    online.replies = [{"stories": [view(lines=[("River board will spend Rs 90 crore.", quote)])]}]
    app.state._builder = lambda *_: {"ollama": app.script, "omniroute": online, "gemini": online}
    app.state.rebuild_llm()
    app.mode(mode="online", consent=app.state.ai_policy.consent_digest(), offline=True)
    result = paste(app, use_ai=True)
    assert result["notice"] == policy.REASONS["offline"]
    assert result["pasted"][0]["snapshot"]["lines_by"] == "text"
    assert online.calls == [] and app.script.calls == []


def test_model_lines_need_an_exact_quote(app):  # noqa: F811
    app.local_model()
    quote = "The Fictional River Board will spend Rs 90 crore on new wells in 14 districts."
    good = ("River board will spend Rs 90 crore on new wells.", quote)
    app.script.replies = [
        {
            "stories": [
                view(lines=[good, ("Wells cost Rs 95 crore.", quote), ("New wells.", "made up words here")])
            ]
        }
    ]
    (story,) = paste(app, use_ai=True)["pasted"]
    assert story["snapshot"]["lines_by"] == "ai"
    assert story["snapshot"]["lines"] == [{"text": good[0], "quote": quote}]
    sent = json.loads(app.script.calls[0][-1].content)["stories"]
    assert len(sent) == 1 and URL not in app.script.calls[0][-1].content
    assert "Zebra" not in everything(app)

    app.script.replies = [{"stories": [view(lines=[("Wells cost Rs 95 crore.", quote)])]}]
    app.conn.execute("delete from llm_cache")
    result = paste(app, use_ai=True)
    assert "no line that the article supports" in result["notice"]
    assert result["pasted"][0]["snapshot"]["lines_by"] == "text"


def test_deleting_during_the_call_stays_deleted(app):  # noqa: F811
    app.local_model()

    def delete(_):
        delete_category(app.conn, "current_affairs")
        quote = "The Fictional River Board will spend Rs 90 crore on new wells in 14 districts."
        return {"stories": [view(lines=[(quote, quote)])]}

    app.script.replies = [delete]
    assert paste(app, use_ai=True)["pasted"] == []


def test_privacy_counts_and_deletes(app):  # noqa: F811
    paste(app)
    counted = {c["id"]: c for c in app.client.get("/privacy/summary", headers=H).json()["categories"]}
    assert counted["current_affairs"]["count"] == 1
    delete_category(app.conn, "current_affairs")
    assert app.daily()["pasted"] == []


@pytest.mark.parametrize("source", ["the-hindu", "economic-times"])
def test_link_only_papers_are_never_read(app, source):  # noqa: F811
    rows = {s["id"]: s for s in app.call("GET", "/sources")["sources"]}
    assert (rows[source]["kind"], rows[source]["link_only"], rows[source]["feed_url"]) == (
        "manual",
        True,
        None,
    )
    app.call("PUT", f"/sources/{source}/live", {"enabled": True, "terms_read": True}, 422)
    detail = app.call("POST", f"/import/{source}", {"xml": "<rss version='2.0'/>"}, 422)["detail"]
    assert "link only" in detail
