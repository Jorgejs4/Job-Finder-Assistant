"""Portales: qué se pide, qué se entiende y qué se avisa cuando uno no da ofertas."""

import importlib
import inspect
import json
import pkgutil

import pytest

import config
import scrapers
from scrapers.base_scraper import BaseScraper
from scrapers.infojobs_scraper import InfoJobsScraper
from scrapers.jooble_scraper import JoobleScraper
from tests.test_offer_filters import Client
from utils.workflow_config import WorkflowConfig
from worker.tenant_worker import TenantWorker

PROVINCES = [{"value": "49", "label": "Valencia/València"}, {"value": "43", "label": "Sevilla"}, {"value": "28", "label": "A Coruña"}]
TELEWORK = [{"value": "3", "label": "Híbrido"}, {"value": "2", "label": "Solo teletrabajo"}]


def offer(code, **extra):
    return {
        "code": code, "title": f"Oferta «{code}»", "companyName": "Acme", "city": "Camas", "description": 'Con "comillas"\ny tildes: años',
        "link": f"//www.infojobs.net/camas/x/of-i{code}?applicationOrigin=search-new&page=1&sortBy=RELEVANCE",
        "publishedAt": "2026-12-02T08:05:28Z", "teleworking": "Híbrido", **extra,
    }


def page(offers, pages=1):
    data = {"offers": offers, "navigation": {"totalPages": pages}, "aggregation": {"province": PROVINCES, "teleworking": TELEWORK}}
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


def test_infojobs_salary_only_when_yearly():
    yearly = offer("a", salary={"range": {"min": 19000, "max": 23000}, "period": "YEAR"})
    hourly = offer("b", salary={"range": {"min": 9, "max": 12}, "period": "HOUR"})
    jobs = Portal(page([yearly, hourly])).scrape_jobs("x", ["España"])
    assert [(job["salary_min"], job["salary_max"]) for job in jobs] == [(19000, 23000), (None, None)]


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
