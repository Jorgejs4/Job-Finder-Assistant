"""Portales: qué se pide, qué se entiende y qué se avisa cuando uno no da ofertas."""

import importlib
import inspect
import json
import pkgutil
from datetime import datetime, timedelta, timezone

import httpx
import pandas as pd
import pytest

from types import SimpleNamespace

import config
import scrapers
from scrapers.base_scraper import BaseScraper
from scrapers.infojobs_scraper import InfoJobsScraper
from scrapers.remotive_scraper import RemotiveScraper
from scrapers.jobspy_scraper import JobSpyScraper, yearly_euros
from scrapers.jooble_scraper import JoobleScraper
from scrapers.linkedin_scraper import LinkedInScraper
from tests.test_offer_filters import Client, Query
from utils.tenant_repository import TenantRepository
from utils.workflow_config import WorkflowConfig
from worker.tenant_worker import TenantWorker, _identity

PROVINCES = [{"value": "49", "label": "Valencia/València"}, {"value": "43", "label": "Sevilla"}, {"value": "28", "label": "A Coruña"}]
TELEWORK = [{"value": "3", "label": "Híbrido"}, {"value": "2", "label": "Solo teletrabajo"}]


def offer(code, **extra):
    return {
        "code": code, "title": f"Oferta «{code}»", "companyName": "Acme", "city": "Camas", "description": 'Con "comillas"\ny tildes: años',
        "link": f"//www.infojobs.net/camas/x/of-i{code}?applicationOrigin=search-new&page=1&sortBy=RELEVANCE",
        "publishedAt": "2026-12-02T08:05:28Z", "teleworking": "Híbrido", **extra,
    }


def page(offers, pages=1, categories=()):
    data = {"offers": offers, "navigation": {"totalPages": pages}, "aggregation": {"province": PROVINCES, "teleworking": TELEWORK, "category": [{"value": value, "count": count} for value, count in categories]}}
    return f"<script>window.__INITIAL_PROPS__ = JSON.parse({json.dumps(json.dumps(data))});</script>"


class Portal(InfoJobsScraper):
    """InfoJobs sin red: responde con las páginas dadas y apunta lo que se pide."""

    PAUSE = 0

    def __init__(self, *pages):
        super().__init__()
        self.pages, self.asked = list(pages), []

    def _get(self, params):
        self.asked.append(params)
        return self.pages.pop(0)


def test_infojobs_learns_the_province_and_reads_every_page():
    portal = Portal(page([]), page([offer("a")], 2), page([offer("b"), offer("a")], 2), page([offer("c")]))
    jobs = portal.scrape_jobs("programador", ["Sevilla"])
    assert [(p.get("provinceIds"), p.get("page")) for p in portal.asked] == [(None, None), ("43", 1), ("43", 2)]
    assert [job["link"] for job in jobs] == ["https://www.infojobs.net/camas/x/of-ia", "https://www.infojobs.net/camas/x/of-ib"]
    assert jobs[0]["description"] == 'Con "comillas"\ny tildes: años' and jobs[0]["title"] == "Oferta «a»"
    # La provincia ya se conoce: el siguiente puesto cuesta una sola petición.
    assert len(portal.scrape_jobs("analista", ["Sevilla"])) == 1 and len(portal.asked) == 4


@pytest.mark.parametrize("place, expected", [
    ("Valencia", {"provinceIds": "49"}), ("a coruña", {"provinceIds": "28"}), ("Remoto", {"teleworkingIds": "2"}),
])
def test_infojobs_translates_any_place(place, expected):
    portal = Portal(page([]), page([offer("a")]))
    portal.scrape_jobs("programador", [place])
    assert expected.items() <= portal.asked[-1].items()


def test_infojobs_whole_country_and_unknown_place():
    portal = Portal(page([offer("a")]), page([offer("b")]))
    assert len(portal.scrape_jobs("programador", ["España"])) == 1
    assert portal.scrape_jobs("programador", ["Atlantis"]) == []


def test_infojobs_reads_the_whole_sector_once_when_it_fits():
    portal = Portal(page([], categories=[("190", 10), ("150", 155)]), page([offer("a")], 3), page([offer("b")], 3), page([offer("c")], 3))
    assert len(portal.scrape_jobs("programador", ["Sevilla"])) == 3
    assert portal.scrape_jobs("analista", ["Sevilla"]) == []
    assert [(p.get("keyword"), p.get("categoryIds"), p.get("provinceIds"), p.get("page")) for p in portal.asked] == [("programador", None, None, None)] + [(None, "150", "43", n) for n in (1, 2, 3)]
    assert not portal.blocked


def test_infojobs_searches_each_role_when_the_sector_is_too_big():
    portal = Portal(page([], categories=[("150", 9)]), page([offer("a")], 90), page([offer("b")]), page([offer("c")]))
    assert [len(portal.scrape_jobs(role, ["Valencia"])) for role in ("programador", "analista")] == [2, 1]
    assert [p.get("keyword") for p in portal.asked] == ["programador", None, "programador", "analista"]


def test_remotive_is_read_once_and_says_what_is_not_for_spain():
    zones = ["Worldwide", "USA", "USA, Canada, Europe, APAC"]
    answer = SimpleNamespace(raise_for_status=lambda: answer, json=lambda: {"jobs": [{"title": f"Dev {n}", "url": f"https://remotive.com/{n}", "candidate_required_location": zone} for n, zone in enumerate(zones)]})
    portal, asked = RemotiveScraper(), []
    portal.client = SimpleNamespace(get=lambda url: asked.append(url) or answer)
    jobs = portal.scrape_jobs("Dev", ["Sevilla"]) + portal.scrape_jobs("Analista", ["Sevilla"])
    assert len(asked) == 1 and [(job["location"], job["elsewhere"]) for job in jobs] == [("Remoto", False), ("Remoto (USA)", True), ("Remoto (USA, Canada, Europe, APAC)", False)]


def test_infojobs_salary_only_when_yearly():
    yearly = offer("a", salary={"range": {"min": 19000, "max": 23000}, "period": "YEAR"})
    hourly = offer("b", salary={"range": {"min": 9, "max": 12}, "period": "HOUR"})
    jobs = Portal(page([yearly, hourly])).scrape_jobs("x", ["España"])
    assert [(job["salary_min"], job["salary_max"]) for job in jobs] == [(19000, 23000), (None, None)]
    assert [job["hourly_pay"] for job in jobs] == [None, {"min": 9, "max": 12, "currency": "€"}]


def test_infojobs_stops_at_the_captcha_for_the_rest_of_the_run():
    portal = Portal(page([]), "<title>InfoJobs</title> geetest captcha")
    assert portal.scrape_jobs("programador", ["Sevilla"]) == []
    assert portal.scrape_jobs("analista", ["Sevilla"]) == []
    assert len(portal.asked) == 2 and "verificación" in portal.problem


def test_jooble_needs_a_key(monkeypatch):
    monkeypatch.setattr(config, "JOOBLE_API_KEY", "")
    assert not JoobleScraper.available()
    monkeypatch.setattr(config, "JOOBLE_API_KEY", "x")
    assert JoobleScraper.available()


def test_default_sites_do_not_repeat_indeed():
    assert WorkflowConfig().jobspy_sites == ["indeed"]


class Fake(BaseScraper):
    def __init__(self, portal, jobs=(), problem="", error=None):
        super().__init__()
        self.portals, self.jobs, self.problem, self.error = [portal], list(jobs), problem, error

    def scrape_jobs(self, *_):
        if self.error:
            raise self.error
        return self.jobs


def test_a_portal_without_offers_is_reported_once():
    client = Client()
    job = {"title": "Backend", "company": "A", "link": "https://x.test/1", "source": "Bueno"}
    blocked = Fake("Bloqueado", problem="pide una verificación")
    fakes = [Fake("Bueno", [job]), blocked, blocked, Fake("Vacío"), Fake("Roto", error=RuntimeError("boom")), Fake("Bueno")]
    TenantWorker(client, "u", scrapers=fakes).run({"locations": ["Sevilla"]})
    assert client.db["job_runs"][0]["errors"] == [
        "Bloqueado: 0 ofertas (pide una verificación)", "Vacío: 0 ofertas", "Roto: 0 ofertas (boom)",
    ]


def test_every_portal_loads_and_says_its_name():
    for module in pkgutil.iter_modules(scrapers.__path__):
        importlib.import_module(f"scrapers.{module.name}")
    portals = [cls for cls in BaseScraper.__subclasses__() if cls.__module__.startswith("scrapers.") and not inspect.isabstract(cls)]
    names = {cls.__name__: cls().portals for cls in portals}
    assert len(names) >= 8 and all(names.values()), names


def listing(site, *rows, error=None):
    """Lo que devuelve JobSpy: una tabla, con los cortes aparte."""
    columns = ["site", "job_url", "title", "company", "location", "date_posted", "description", "is_remote", "min_amount", "max_amount", "interval", "currency"]
    frame = pd.DataFrame([{"site": site, "title": "Dev", "company": "Acme", "location": "Sevilla", **row} for row in rows], columns=columns)
    frame.attrs = {"errors": {site: error} if error else {}, "warnings": {}}
    return frame


def linkedin(*frames):
    asked, slept, frames = [], [], list(frames)
    portal = LinkedInScraper(search=lambda **kwargs: asked.append(kwargs) or frames.pop(0), sleep=slept.append)
    return portal, asked, slept


def test_linkedin_waits_and_goes_on_where_it_was(monkeypatch):
    url = "https://www.linkedin.com/jobs/view/{}".format
    monkeypatch.setattr(LinkedInScraper, "MAX_WAITS", 1)
    portal, asked, slept = linkedin(
        listing("linkedin", {"job_url": url(1)}, {"job_url": url(2)}, error="response status code 429 (blocked: use a proxy)"),
        listing("linkedin", {"job_url": url(3)}), listing("linkedin", error="response status code 429"),
    )
    assert [job["link"] for job in portal.scrape_jobs("x", ["Sevilla"])] == [url(1), url(2), url(3)]
    assert [call["offset"] for call in asked] == [0, 2] and portal.COOLDOWN in slept and not portal.blocked
    # Sin esperas, no insiste más en toda la búsqueda.
    assert portal.scrape_jobs("y", ["Sevilla"]) == [] and portal.scrape_jobs("z", ["Sevilla"]) == []
    assert len(asked) == 3 and portal.blocked == {"LinkedIn": "ha cortado por demasiadas consultas"}


def test_linkedin_starts_with_the_roles_that_have_waited_longest():
    done = {"a | Sevilla, Andalucía, España": "2026-12-28T08:00", "b | Sevilla, Andalucía, España": "2026-12-27T08:00"}
    portal = LinkedInScraper(last=done)
    assert portal._query("a", "Sevilla")[2] in done
    assert portal.order(["a", "b", "c", "d"], ["Sevilla"]) == ["c", "d", "b", "a"]
    assert portal.order(["a", "b"], ["Sevilla", "Remoto"]) == ["a", "b"]  # A los dos les falta un lugar: manda el orden del perfil.


def test_linkedin_only_asks_for_what_is_new_since_each_query_was_completed():
    url, now = "https://www.linkedin.com/jobs/view/{}".format, datetime.now(timezone.utc)
    portal, asked, _ = linkedin(listing("linkedin", {"job_url": url(1)}), listing("linkedin"), listing("linkedin"), listing("linkedin", error="response status code 429"))
    portal._waits["search"] = 0
    place = "Sevilla, Andalucía, España"
    portal._last = {f"a | {place}": (now - timedelta(hours=12)).isoformat(), f"b | {place}": (now - timedelta(days=90)).isoformat()}
    for role in "abcd":
        portal.scrape_jobs(role, ["Sevilla"])
    # Hace 12 horas más el margen; hace mucho y nunca, el mes entero.
    assert [call["hours_old"] for call in asked] == [37, 720, 720, 720]
    # La cortada no cuenta como hecha.
    assert {key: links for key, (_, links) in portal.searched.items()} == {f"a | {place}": {url(1)}, f"b | {place}": set(), f"c | {place}": set()}


def test_a_query_with_postponed_offers_is_asked_again():
    client, moment = Client(), "2026-12-27T08:00:00+00:00"
    url = "https://www.linkedin.com/jobs/view/{}".format
    portal = Fake("LinkedIn", [{"title": "Dev", "link": url(n), "source": "LinkedIn", "description": ""} for n in (1, 2, 3)])
    portal.searched = {"leída": (moment, {url(1)}), "cerrada": (moment, {url(2)}), "sin texto": (moment, {url(1), url(3)})}
    replies = {url(1): ("Texto. " * 50, "open"), url(2): ("", "closed"), url(3): ("", "unknown")}
    counts = TenantWorker(client, "u", scrapers=[portal], readers={"linkedin.com": replies.get}, sleep=lambda _: None).run({"locations": ["Sevilla"]})
    assert TenantRepository(client, "u").last_searches() == {"leída": moment, "cerrada": moment}
    assert all(isinstance(value, int) for value in counts.values())  # Lo que se devuelve sale en un registro público.


def test_linkedin_waits_to_read_a_text_even_if_the_search_was_cut():
    portal, _, slept = linkedin()
    portal._stopped, portal._waits["search"] = True, 0
    replies = [httpx.Response(429), httpx.Response(200, text='<a href="#apply"></a><div class="show-more-less-html__markup">Hola</div>'), httpx.Response(404)]
    portal.client = httpx.Client(transport=httpx.MockTransport(lambda _: replies.pop(0)))
    assert portal.read_offer("https://www.linkedin.com/jobs/view/1") == ("Hola", "open") and slept == [portal.COOLDOWN]
    assert portal.read_offer("https://www.linkedin.com/jobs/view/2") == ("", "closed") and len(slept) == 1


def test_jobspy_gives_yearly_euros_and_says_who_blocked(monkeypatch):
    asked = {}
    rows = [
        {"job_url": "https://x.test/1", "min_amount": 17100.0, "max_amount": 35652.0, "interval": "yearly", "currency": "EUR"},
        {"job_url": "https://x.test/2", "max_amount": 2000.0, "interval": "monthly", "currency": "EUR"},
        {"job_url": "https://x.test/3", "min_amount": 90000.0, "max_amount": 95000.0, "interval": "yearly", "currency": "USD"},
        {"job_url": "https://x.test/4"},
    ]
    monkeypatch.setattr("jobspy.scrape_jobs", lambda **kwargs: asked.update(kwargs) or listing("indeed", *rows, error="response status code 403"))
    portal = JobSpyScraper(sites=["indeed"])
    jobs = portal.scrape_jobs("x", ["Sevilla"])
    assert [(job["salary_min"], job["salary_max"]) for job in jobs] == [(17100, 35652), (24000, 24000), (None, None), (None, None)]
    assert asked["hours_old"] == 720
    assert portal.blocked == {"JobSpy/indeed": "no ha dejado consultar: error 403"}


@pytest.mark.parametrize("pay, yearly", [
    ((10, 12, "hourly"), (20800, 24960)), ((18000, 22000, "monthly"), (18000, 22000)), ((9000, 11000, "monthly"), (108000, 132000)),
    ((160000, 200000, "yearly"), (160000, 200000)), ((1500, "", "monthly"), (18000, 18000)), ((1500, 1800, ""), (None, None)),
])
def test_pay_per_year(pay, yearly):
    assert yearly_euros(*pay, "EUR") == yearly


def test_a_portal_cut_halfway_is_reported_too():
    client = Client()
    cut = Fake("LinkedIn", [{"title": "Dev", "link": "https://x.test/1", "source": "LinkedIn"}])
    cut.blocked = {"LinkedIn": "ha cortado por demasiadas consultas"}
    TenantWorker(client, "u", scrapers=[cut]).run({"locations": ["Sevilla"]})
    assert client.db["job_runs"][0]["errors"] == ["LinkedIn: búsqueda incompleta (ha cortado por demasiadas consultas)"]


def test_linkedin_offers_are_not_repeated_and_only_new_ones_are_read():
    client, read = Client(), []
    text = "Descripción completa. " * 20 + "Fin."
    old = "https://es.linkedin.com/jobs/view/dev-at-acme-111"
    TenantRepository(client, "u").upsert_job({"canonical_url": old, "title": "Dev", "source": "LinkedIn", "description": text})
    offers = [{"title": "Dev", "link": f"https://www.linkedin.com/jobs/view/{n}", "source": "LinkedIn", "description": "", "salary_min": 20000} for n in (111, 222, 333)]
    offers.append({"title": "Sin texto", "link": "https://x.test/1", "source": "InfoJobs", "description": ""})
    worker = TenantWorker(client, "u", scrapers=[Fake("LinkedIn", offers)], readers={"linkedin.com": lambda url: read.append(url) or (("", "closed") if "333" in url else (text, "open"))}, sleep=lambda _: None)
    worker.run({"locations": ["Sevilla"]})
    saved = {job.canonical_url: job for job in TenantRepository(client, "u").list_jobs()}
    assert set(saved) == {old, "https://www.linkedin.com/jobs/view/222", "https://x.test/1"}
    assert saved[old].description == saved["https://www.linkedin.com/jobs/view/222"].description == text
    assert read == [f"https://www.linkedin.com/jobs/view/{n}" for n in (222, 333)]
    assert client.db["jobs"][0]["salary_min"] == 20000


@pytest.mark.parametrize("url, same", [
    ("https://es.linkedin.com/jobs/view/c%2B%2B-dev-2-at-acme-3-4451", "linkedin:4451"), ("https://www.linkedin.com/jobs/view/4451", "linkedin:4451"),
    ("https://linkedin.com/jobs/view/4451/?trk=x", "linkedin:4451"), ("https://www.tecnoempleo.com/dev-remoto/node-aws/rf-6bc8130a3237e339c342", "tecnoempleo:6bc8130a3237e339c342"), ("https://es.indeed.com/viewjob?jk=1", "https://es.indeed.com/viewjob?jk=1"),
])
def test_one_offer_one_identity(url, same):
    assert _identity(url) == same


class StrictQuery(Query):
    """Como la base real: no admite dos ofertas con el mismo portal e identificador."""

    def execute(self):
        result = super().execute()
        keys = [(row.get("user_id"), row.get("source"), row["source_job_id"]) for row in self.db.get("jobs", []) if row.get("source_job_id")]
        assert len(keys) == len(set(keys)), "duplicate key value violates unique constraint"
        return result


class StrictClient(Client):
    def table(self, name):
        return StrictQuery(self.db, name)


@pytest.mark.parametrize("source, kept, closed", [
    ("LinkedIn", "https://es.linkedin.com/jobs/view/dev-at-acme-111", "https://www.linkedin.com/jobs/view/111"),
    ("GetOnBoard", "https://www.getonbrd.com/jobs/programming/dev-acme", "https://www.getonbrd.com/empleos/dev-acme"),
])
def test_an_offer_saved_twice_does_not_break_the_search(source, kept, closed):
    client = StrictClient()
    repo = TenantRepository(client, "u")
    for url, extra in ((kept, {}), (closed, {"sync_status": "closed"})):
        repo.upsert_job({"canonical_url": url, "source_job_id": url, "title": "Dev", "source": source, "description": "Texto", **extra})
    offer = {"title": "Dev nuevo", "link": closed, "source": source, "description": "Texto"}
    TenantWorker(client, "u", scrapers=[Fake(source, [offer])]).run({"locations": ["Sevilla"]})
    assert client.db["job_runs"][0]["status"] == "completed"
    assert [(row["title"], row["source_job_id"]) for row in client.db["jobs"]] == [("Dev nuevo", kept), ("Dev", closed)]


def test_linkedin_makes_few_queries_per_search():
    portal, asked, _ = linkedin(*[listing("linkedin") for _ in range(LinkedInScraper.MAX_QUERIES)])
    for role in "abcdefg":
        portal.scrape_jobs(role, ["Sevilla"])
    assert len(asked) == LinkedInScraper.MAX_QUERIES == len(portal.searched) and not portal.blocked


def test_infojobs_uses_its_api_when_there_are_keys(monkeypatch):
    monkeypatch.setattr(config, "INFOJOBS_CLIENT_ID", "id")
    monkeypatch.setattr(config, "INFOJOBS_CLIENT_SECRET", "secret")
    answers = {"offer": {"totalPages": 1, "offers": [{"title": "Dev", "city": "Camas", "link": "https://www.infojobs.net/camas/x/of-iab1", "author": {"name": "Acme"}, "published": "2026-12-02T08:05:28Z"}]},
               "ab1": {"active": True, "description": "Texto", "minPay": {"amountValue": "20.000 €", "periodValue": "Bruto/año"}}}
    portal, asked = InfoJobsScraper(), []

    def get(url, **kwargs):
        asked.append((url, kwargs))
        answer = SimpleNamespace(status_code=200, json=lambda: answers[url.rsplit("/", 1)[1]])
        answer.raise_for_status = lambda: answer
        return answer

    portal.client = SimpleNamespace(get=get)
    [job] = portal.scrape_jobs("x", ["Sevilla"])
    assert (job["company"], job["location"], job["date_posted"]) == ("Acme", "Camas, España", "2026-12-02")
    assert asked[0][1]["params"]["province"] == "sevilla" and asked[0][1]["auth"] == ("id", "secret")
    assert portal.read_offer(job["link"]) == ("Texto\nSalario: 20.000 € Bruto/año", "open")
