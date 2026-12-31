"""Avisos de Telegram: qué se envía, cuándo y qué pasa si falla."""

from datetime import datetime, timedelta, timezone

import httpx
import pytest

from tests.test_offer_filters import Client
from utils.tenant_repository import Job, TenantRepository
from utils.workflow_config import WorkflowConfig
from worker import notices
from worker.tenant_worker import TenantWorker

NOW = datetime.now(timezone.utc)
ago = lambda **kwargs: (NOW - timedelta(**kwargs)).isoformat()


def offer(number, score=80, scored=None, analysis=None, **extra):
    return Job(**{
        "id": str(number), "title": f"Dev {number}", "company": "Acme", "canonical_url": f"https://remotive.com/{number}", "last_seen_at": ago(hours=1),
        "analysis": {"match_score": score, "scored_at": scored or ago(hours=1), **(analysis or {})}, **extra,
    })


def setup(notify={"telegram_chat": 7, "min_score": 70}, applications=None, runs=()):
    client = Client()
    client.db["user_profiles"] = [{"id": "u", "preferences": {"notify": notify, "applications": applications or {}}}]
    client.db["job_runs"] = [{"id": f"r{i}", "user_id": "u", "run_key": str(i), "status": "completed", **run} for i, run in enumerate(runs)]
    return TenantRepository(client, "u")


def deliver(repo, jobs, settings=None, problem="", token="t"):
    sent = []
    result = notices.notify(repo, jobs, settings or WorkflowConfig(), token=token, now=NOW, send=lambda *args: sent.append(args) or problem)
    return result, sent


def test_only_new_open_fitting_offers_best_first():
    settings = WorkflowConfig(min_offer_experience=0, max_offer_experience=3, min_salary=30000)
    jobs = [
        offer(1, 75), offer(2, 95), offer(3, 69), offer(4, status="Aplicado"), offer(5, archived=True), offer(6, sync_status="closed"),
        offer(7, scored=ago(days=3)), offer(8, analysis={"required_experience": 6}), offer(9, salary_max=20000), offer(10, last_seen_at=ago(days=90)),
        offer(11, 71, analysis={"required_experience": None}, salary_max=40000), Job(title="Sin analizar", canonical_url="https://remotive.com/12"),
    ]
    (count, problem), sent = deliver(setup(), jobs, settings)
    assert (count, problem) == (3, "") and sent[0][:2] == ("t", 7)
    text = sent[0][2]
    assert text.index("Dev 2") < text.index("Dev 1<") < text.index("Dev 11<") and text.count("Dev ") == 3


def test_applications_are_reminded_once():
    jobs = [offer(n, status="Aplicado") for n in (1, 2, 3)] + [offer(4, status="Entrevista")]
    applications = {"1": {"since": ago(days=8)}, "2": {"since": ago(days=9), "followed_at": ago(days=1)}, "3": {"since": ago(days=7, hours=2)}, "4": {"since": ago(days=9)}}
    (count, _), sent = deliver(setup(applications=applications), jobs)
    assert count == 2 and "Dev 1" in sent[0][2] and "Dev 3" in sent[0][2]
    (count, _), sent = deliver(setup(applications=applications, runs=[{"finished_at": ago(hours=21), "stats": {"notified": 1}}]), jobs)
    assert count == 1 and "Dev 3" in sent[0][2] and "Dev 1" not in sent[0][2]


def test_only_from_80_by_default():
    (count, _), sent = deliver(setup({"telegram_chat": 7}), [offer(1, 79), offer(2, 80)])
    assert count == 1 and "Dev 2" in sent[0][2]


@pytest.mark.parametrize("hours, notified, expected", [(3, 2, 0), (3, 0, 1), (21, 2, 1)])
def test_once_a_day(hours, notified, expected):
    (count, _), _ = deliver(setup(runs=[{"finished_at": ago(hours=hours), "stats": {"notified": notified}}]), [offer(1)])
    assert count == expected


@pytest.mark.parametrize("notify, token", [(None, "t"), ({"telegram_chat": None}, "t"), ({"telegram_chat": 7}, "")])
def test_silent_until_connected(notify, token):
    assert deliver(setup(notify), [offer(1)], token=token) == ((0, ""), [])


def test_nothing_to_say_sends_nothing():
    assert deliver(setup(), [offer(1, 10)]) == ((0, ""), [])


def test_titles_cannot_break_the_message():
    jobs = [offer(n, title="<b>C&A</b>" * 40, company="<x>" * 40, canonical_url="https://remotive.com/?a=1&b=" + "&" * 250) for n in range(30)]
    text = notices.message(jobs, jobs)
    assert "<b>C" not in text and "&lt;b&gt;C&amp;A" in text and "y 20 más" in text
    assert 'href="javascript' not in notices.message([offer(1, canonical_url="javascript:alert(1)")], [])


def test_the_token_never_shows(monkeypatch):
    def fail(url, **_):
        raise httpx.ConnectError(f"failed {url}")

    monkeypatch.setattr(notices.httpx, "post", fail)
    assert notices.send_telegram("SECRETO", 7, "x") == "error de conexión: ConnectError"
    monkeypatch.setattr(notices.httpx, "post", lambda url, **_: httpx.Response(403))
    assert notices.send_telegram("SECRETO", 7, "x") == "error 403"


def search(client, notifier):
    class Portal:
        source = "remotive"

        def search(self, *_, **__):
            return []

    client.db.setdefault("user_profiles", [{"id": "u", "profession": "Dev", "locations": ["Remoto"], "preferences": {}}])
    worker = TenantWorker(client, "u", scrapers=[Portal()], analyzer=lambda *_: {"match_score": 90}, checker=lambda _: {}, notifier=notifier)
    return worker.run()


def test_a_failing_notice_does_not_spoil_the_search():
    def broken(*_):
        raise RuntimeError("SECRETO")

    client = Client()
    search(client, broken)
    run = client.db["job_runs"][0]
    assert run["status"] != "failed" and "SECRETO" not in str(run) and "Telegram" in str(run["errors"])


def test_the_notice_is_counted_in_the_run():
    client = Client()
    search(client, lambda *_: (3, ""))
    assert client.db["job_runs"][0]["stats"]["notified"] == 3
