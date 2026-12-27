"""Lo que hace que una búsqueda acabe a tiempo y no enseñe ofertas repetidas o imposibles."""

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import httpx
import pytest

import utils.gemini_client as gemini
from scrapers.getonbrd_scraper import GetOnBoardScraper
from tests.test_offer_filters import Client, ago, rows
from utils.offer_rules import ELSEWHERE_REASON
from utils.tenant_repository import TenantRepository
from worker.tenant_worker import MAX_SECONDS, TenantWorker, _identity

GOB = "https://www.getonbrd.com/jobs/{}".format


class Portal:
    def __init__(self, *offers, before=lambda: None):
        self.offers, self.before = offers, before

    def scrape_jobs(self, *_):
        self.before()
        return [{"title": "Dev", "source": "Test", "description": "x", **offer} for offer in self.offers]


def search(client, *portals, analyzer=lambda *_: {"match_score": 50, "estimated_salary": 1}, **extra):
    return TenantWorker(client, "u", scrapers=portals, analyzer=analyzer, **extra).run({})


def save(client, link, **extra):
    return TenantRepository(client, "u").upsert_job({"canonical_url": link, "title": link, "source": "GetOnBoard", "last_seen_at": ago(hours=1), **extra})


def by_link(client):
    return {row["canonical_url"]: row for row in client.db["jobs"]}


@pytest.mark.parametrize("url", ["programming/dev-acme-santiago-93a", "programacion/dev-acme-santiago-93a", "dev-acme-santiago-93a"])
def test_getonboard_gives_one_offer_with_many_links(url):
    assert _identity(GOB(url)) == "getonbrd:dev-acme-santiago-93a"
    assert _identity(GOB(url).replace(".com/", ".com:8443/")) == "getonbrd:dev-acme-santiago-93a"


def test_saved_copies_are_hidden_and_your_application_wins():
    client = Client()
    save(client, GOB("programming/a-1"), analysis={"match_score": 9})
    save(client, GOB("programacion/a-1"))
    save(client, GOB("programming/b-2"), analysis={"match_score": 9})
    save(client, GOB("programacion/b-2"), status="Aplicado")
    search(client, Portal({"link": GOB("a-1"), "title": "A"}, {"link": GOB("b-2"), "title": "B"}))
    state = {link: (row["sync_status"], row.get("invalid_reason")) for link, row in by_link(client).items()}
    assert state == {
        GOB("programming/a-1"): ("active", None), GOB("programacion/a-1"): ("closed", "Repetida"),
        GOB("programming/b-2"): ("closed", "Repetida"), GOB("programacion/b-2"): ("active", None),
    }


def test_offers_you_cannot_take_from_your_places():
    client, analyzed = Client(), []
    for name in ("a-1", "b-2"):
        save(client, GOB(name), status="Aplicado" if name == "b-2" else "Nuevo")
    away = [{"link": GOB(name), "title": name, "elsewhere": True} for name in ("a-1", "b-2", "c-3")]
    search(client, Portal(*away), analyzer=lambda job, _: analyzed.append(job.title) or {"match_score": 1})
    saved = by_link(client)
    assert set(saved) == {GOB("a-1"), GOB("b-2")} and analyzed == ["b-2"]
    assert saved[GOB("a-1")]["archive_reason"] == ELSEWHERE_REASON and not saved[GOB("b-2")]["archived"]
    search(client, Portal({"link": GOB("a-1"), "title": "a-1", "elsewhere": False}))
    assert by_link(client)[GOB("a-1")]["archived"] is False


def offer(slug, modality, cities=(), countries=("Remote",), regions=()):
    named = lambda names: {"data": [{"attributes": {"name": name}} for name in names]}
    return {"id": slug, "links": {"public_url": GOB(slug)}, "attributes": {
        "title": slug, "remote": "remote" in modality and modality != "no_remote", "remote_modality": modality, "countries": list(countries),
        "description": "<p>Python</p>", "projects": "<p>Haremos cosas</p>", "published_at": 1797463867,
        "location_cities": named(cities), "location_regions": named(regions), "company": {"data": {"attributes": {"name": "Acme"}}},
    }}


def test_getonboard_reads_everything_once_and_knows_the_place():
    pages = [
        [offer("cl", "hybrid", ["Santiago"], ["Chile"]), offer("sev", "no_remote", ["Sevilla"], ["Spain"])],
        [offer("libre", "fully_remote"), offer("sur", "remote_local", regions=["Sudamérica"]), offer("ue", "remote_local", regions=["Europa"]), offer("nada", "remote_local", regions=["Remoto"])],
    ]
    asked = []

    def reply(request):
        number = int(request.url.params["page"])
        asked.append(number)
        return httpx.Response(200, json={"data": pages[number - 1], "meta": {"total_pages": 2}})

    portal = GetOnBoardScraper()
    portal.client = httpx.Client(transport=httpx.MockTransport(reply))
    jobs = {job["title"]: job for job in portal.scrape_jobs("x", ["Sevilla"])}
    assert portal.scrape_jobs("y", ["Sevilla"]) == [] and asked == [1, 2] and not portal.blocked
    assert {name: job["elsewhere"] for name, job in jobs.items()} == {"cl": True, "sev": False, "libre": False, "sur": True, "ue": False, "nada": False}
    assert jobs["cl"]["location"] == "Santiago (Chile)" and jobs["sur"]["location"] == "Remoto (Sudamérica)" and jobs["libre"]["location"] == jobs["nada"]["location"] == "Remoto"
    assert jobs["cl"]["company"] == "Acme" and jobs["cl"]["description"] == "Haremos cosas\n\nPython" and jobs["cl"]["date_posted"] == "2026-12-16"


def test_getonboard_cut_halfway_is_reported():
    portal = GetOnBoardScraper()
    portal.client = httpx.Client(transport=httpx.MockTransport(lambda _: httpx.Response(500)))
    assert portal.scrape_jobs("x", ["Sevilla"]) == [] and portal.blocked == {"GetOnBoard": "error de conexión: HTTPStatusError"}


def test_portals_are_read_at_the_same_time():
    meet = threading.Barrier(2, timeout=5)  # Si fueran uno detrás de otro, nadie llegaría a juntarse.
    client = Client()
    search(client, Portal({"link": "https://x.test/1", "title": "A"}, before=meet.wait), Portal({"link": "https://x.test/2", "title": "B"}, before=meet.wait))
    assert set(rows(client)) == {"A", "B"}


def test_every_search_keeps_its_own_row_and_dead_ones_are_closed():
    client = Client()
    client.db["job_runs"] = [
        {"id": "muerta", "user_id": "u", "run_key": "a", "status": "running", "started_at": ago(hours=5), "errors": []},
        {"id": "perdida", "user_id": "u", "run_key": "b", "status": "queued", "started_at": ago(hours=5), "errors": []},
    ]
    search(client, Portal())
    search(client, Portal())
    runs = client.db["job_runs"]
    assert [run["status"] for run in runs] == ["failed", "failed", "completed", "completed"]
    assert [run["errors"] for run in runs[:2]] == [["Se cortó antes de terminar"], ["No llegó a arrancar"]]


@pytest.mark.parametrize("error, reason", [(KeyboardInterrupt(), "Se cortó antes de terminar"), (RuntimeError("sin red"), "sin red")])
def test_a_broken_search_says_so(error, reason):
    client = Client()

    def broken(_jobs):
        raise error

    with pytest.raises(type(error)):
        search(client, Portal({"link": "https://x.test/1"}), checker=broken)
    assert (client.db["job_runs"][0]["status"], client.db["job_runs"][0]["errors"]) == ("failed", [reason])


def test_the_search_stops_before_actions_cuts_it():
    client, analyzed = Client(), []
    analyzer = lambda job, _: analyzed.append(job) or {"match_score": 50, "estimated_salary": 1}
    search(client, Portal(*({"link": f"https://x.test/{n}"} for n in range(4))), analyzer=analyzer, clock=lambda: MAX_SECONDS + 1 if analyzed else 0)
    run = client.db["job_runs"][0]
    assert run["stats"]["analyzed"] == 1 and run["errors"][-1] == "Se acabó el tiempo: 3 ofertas esperan a la próxima búsqueda"


def test_settings_do_not_repeat_the_analysis_and_a_new_text_does():
    client, analyzed = Client(), []
    count = lambda job, _: analyzed.append(job.description) or {"match_score": 50, "estimated_salary": 1}
    portal = lambda text: Portal({"link": "https://x.test/1", "description": text})
    for text, config in (("uno", {}), ("uno", {"min_salary": 40000, "max_gemini_jobs": 9}), ("dos", {})):
        TenantWorker(client, "u", scrapers=[portal(text)], analyzer=count).run(config)
    assert analyzed == ["uno", "dos"]


def test_reanalysis_uses_the_new_cv_and_starts_with_what_has_no_score():
    client, analyzed = Client(), []
    count = lambda job, _: analyzed.append(job.title) or {"match_score": 50, "estimated_salary": 1}
    TenantWorker(client, "u", scrapers=[Portal({"link": "https://x.test/1", "title": "A"})], analyzer=count, profile_key="cv-1").run({})
    save(client, "https://x.test/2", title="B")
    again = lambda key, **config: TenantWorker(client, "u", analyzer=count, profile_key=key).run({"reanalyze": True, **config})
    again("cv-1")
    assert analyzed == ["A", "B"]
    again("cv-2")
    again("cv-2")
    assert sorted(analyzed[2:]) == ["A", "B"]


def test_offers_left_without_analysis_are_picked_up_later():
    client, analyzed = Client(), []
    save(client, GOB("vieja-1"))
    save(client, GOB("cerrada-1"), sync_status="closed")
    search(client, Portal(), analyzer=lambda job, _: analyzed.append(job.title) or {"match_score": 50, "estimated_salary": 1}, checker=lambda _: {})
    assert analyzed == [GOB("vieja-1")]


def no_quota(period):
    """El aviso de Google, tal como llega."""
    return 429, {"error": {"code": 429, "status": "RESOURCE_EXHAUSTED", "message": "You exceeded your current quota.", "details": [
        {"@type": "type.googleapis.com/google.rpc.QuotaFailure", "violations": [{"quotaId": f"GenerateRequests{period}PerProjectPerModel-FreeTier"}]},
        {"@type": "type.googleapis.com/google.rpc.RetryInfo", "retryDelay": "7s"},
    ]}}


class Now:
    """Un reloj que solo avanza cuando alguien duerme."""

    def __init__(self):
        self.time, self.slept = 0.0, []

    def monotonic(self):
        return self.time

    def sleep(self, seconds):
        self.slept.append(seconds)
        self.time += seconds


def answer(text):
    return 200, {"candidates": [{"content": {"role": "model", "parts": [{"text": text}]}, "finishReason": "STOP"}]}


@pytest.fixture
def google(monkeypatch):
    """La librería de verdad contra un Google de mentira: (respuestas) -> cliente, esperas y claves usadas."""
    replies, used = [], []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            self.rfile.read(int(self.headers["content-length"]))
            used.append(self.headers["x-goog-api-key"])
            status, body = replies.pop(0)
            data = json.dumps(body).encode()
            self.send_response(status)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def log_message(self, *_):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    monkeypatch.setenv("GOOGLE_GEMINI_BASE_URL", f"http://127.0.0.1:{server.server_port}")
    clock = Now()
    monkeypatch.setattr(gemini, "time", clock)

    def client(keys, *answers):
        replies.extend(answers)
        monkeypatch.setattr(gemini.config, "GEMINI_API_KEYS", keys)
        return gemini.GeminiClient(), clock.slept, used

    yield client
    server.shutdown()


OK = answer('{"off_profile": []}')


def test_a_key_returns_when_its_minute_is_over(google):
    client, slept, used = google(["k1", "k2"], no_quota("PerMinute"), no_quota("PerMinute"), OK)
    assert client.off_profile_titles("x", ["Dev"]) == set()
    assert used == ["k1", "k2", "k1"] and sum(slept) == 8  # Los 7 que pide Google y uno de margen.


def test_a_day_without_quota_is_not_insisted(google):
    client, slept, used = google(["k1", "k2"], no_quota("PerDay"), no_quota("PerDay"))
    with pytest.raises(gemini.GeminiExhausted):
        client.off_profile_titles("x", ["Dev"])
    assert sum(slept) == 0 and used == ["k1", "k2"]


def test_a_passing_failure_is_retried(google):
    busy = 503, {"error": {"code": 503, "status": "UNAVAILABLE", "message": "overloaded"}}
    client, slept, _ = google(["k1"], busy, answer('{"off_profile": '), OK)
    assert client.off_profile_titles("x", ["Dev"]) == set() and slept == [5, 6]


def test_a_wrong_key_is_not_retried(google):
    client, slept, used = google(["k1"], (400, {"error": {"code": 400, "status": "INVALID_ARGUMENT", "message": "API key not valid"}}))
    with pytest.raises(gemini.errors.ClientError):
        client.off_profile_titles("x", ["Dev"])
    assert slept == [] and used == ["k1"]


def test_a_dropped_connection_is_retried(google, monkeypatch):
    client, slept, _ = google(["k1"], OK)
    monkeypatch.setenv("GOOGLE_GEMINI_BASE_URL", "http://127.0.0.1:9")
    with pytest.raises(RuntimeError, match="tras 3 intentos"):
        gemini.GeminiClient().off_profile_titles("x", ["Dev"])
    assert slept == [5, 10]


def test_the_search_stops_at_once_without_daily_quota():
    client, tried = Client(), []

    def exhausted(job, _):
        tried.append(job.title)
        raise gemini.GeminiExhausted("sin cuota")

    search(client, Portal(*({"link": f"https://x.test/{n}"} for n in range(4))), analyzer=exhausted)
    assert len(tried) == 1 and client.db["job_runs"][0]["errors"] == ["sin cuota", "Gemini ha dejado de responder: 4 ofertas esperan a la próxima búsqueda"]
