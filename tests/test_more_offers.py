"""TecnoEmpleo por provincias enteras y Himalayas."""

import httpx
import pytest

from scrapers.himalayas_scraper import HimalayasScraper
from scrapers.tecnobs_scraper import TecnoJobsScraper
from tests.test_offer_filters import Client
from worker.tenant_worker import TenantWorker


def tecnoempleo(totals, monkeypatch):
    """Un TecnoEmpleo sin red: `totals` dice cuántas ofertas tiene cada consulta."""
    portal, asked = TecnoJobsScraper(), []
    monkeypatch.setattr("scrapers.tecnobs_scraper.time.sleep", lambda _: None)

    def fetch(_url, params):
        asked.append(params)
        name = params.get("pr", "") + params.get("te", "") + params.get("en_remoto", "")
        total, number = totals.get(name, 0), int(params.get("pagina", 1))
        cards = "".join(f'<div><a href="/dev/java/rf-{sum(map(ord, name)):x}{n:04x}">Dev {n}</a></div>' for n in range((number - 1) * 30, min(total, number * 30)))
        count = f"{total:,}".replace(",", ".")
        return f'<h1>{count} Ofertas</h1><select name="pr"><option value="">Elige</option><option value="231">A Coruña</option><option value="274">Sevilla</option></select>{cards}'

    portal._fetch = fetch
    return portal, asked


def test_tecnoempleo_reads_a_whole_province_once(monkeypatch):
    portal, asked = tecnoempleo({",274,": 65}, monkeypatch)
    assert len(portal.scrape_jobs("Dev", ["Sevilla"])) == 65 and portal.scrape_jobs("Data", ["Sevilla"]) == []
    assert [query.get("pagina", "1") for query in asked if query.get("pr") == ",274,"] == ["1", "2", "3"]


def test_tecnoempleo_searches_each_role_where_there_are_too_many(monkeypatch):
    portal, asked = tecnoempleo({",231,": 1300, ",231,Dev": 200, ",231,Data": 10}, monkeypatch)
    assert len(portal.scrape_jobs("Dev", ["A Coruña"])) == 90 and len(portal.scrape_jobs("Data", ["A Coruña"])) == 10
    assert len([query for query in asked if "te" not in query]) == 1


def test_tecnoempleo_reads_every_place(monkeypatch):
    portal, _ = tecnoempleo({",274,": 3, ",1,": 4}, monkeypatch)
    assert len(portal.scrape_jobs("Dev", ["Sevilla", "Remoto"])) == 7


def test_tecnoempleo_stops_and_says_so_when_it_does_not_answer(monkeypatch):
    portal, _ = tecnoempleo({}, monkeypatch)
    portal._fetch = lambda *_: ""
    portal.get_html = lambda *_: ""
    assert portal.scrape_jobs("Dev", ["Sevilla"]) == [] and portal.blocked == {"TecnoEmpleo": "no ha respondido"}


def himalayas(answer, monkeypatch, **options):
    portal, asked = HimalayasScraper(**options), []
    monkeypatch.setattr("scrapers.himalayas_scraper.time.sleep", lambda _: None)
    portal.client = httpx.Client(transport=httpx.MockTransport(lambda request: asked.append(dict(request.url.params)) or answer(request)))
    return portal, asked


def offers(total):
    def answer(request):
        first = (int(request.url.params["page"]) - 1) * 20
        jobs = [{"title": f"Dev {n}", "companyName": "Acme", "applicationLink": f"https://himalayas.app/companies/acme/jobs/{n}", "description": "<p>Python</p>", "pubDate": "1797964730",
                 "minSalary": 20, "maxSalary": 30, "salaryPeriod": "hourly", "currency": "EUR" if n else "USD"} for n in range(first, min(total, first + 20))]
        return httpx.Response(200, json={"totalCount": total, "jobs": jobs})
    return answer


@pytest.mark.parametrize("years, level", [(2, "Entry-level,Mid-level"), (8, None), (None, None)])
def test_himalayas_asks_for_your_level(years, level, monkeypatch):
    portal, asked = himalayas(offers(25), monkeypatch, max_years=years)
    jobs = portal.scrape_jobs("Dev", ["Sevilla"])
    assert len(jobs) == 25 and len(asked) == 2 and {query.get("seniority") for query in asked} == {level} and asked[0]["country"] == "ES"
    assert [job["salary_min"] for job in jobs[:2]] == [None, 41600] and jobs[0]["location"] == "Remoto"  # En dólares no se compara.
    assert [job["hourly_pay"]["currency"] for job in jobs[:2]] == ["$", "€"]


def test_himalayas_stops_when_it_fails(monkeypatch):
    portal, asked = himalayas(lambda _: httpx.Response(429), monkeypatch)
    assert portal.scrape_jobs("Dev", []) == portal.scrape_jobs("Data", []) == [] and len(asked) == 1 and portal.blocked


def test_a_portal_read_at_once_uses_the_room_of_all_its_roles():
    class Whole:
        """Lo da todo con el primer puesto, como TecnoEmpleo."""
        def __init__(self):
            self.offers = [{"link": f"https://x.test/{n}", "title": f"Dev {n}", "source": "Test"} for n in range(5)]

        def scrape_jobs(self, *_):
            offers, self.offers = self.offers, []
            return offers

    class Role:
        def __init__(self, scraper):
            self.scraper, self.scrape_jobs = scraper, scraper.scrape_jobs

    for roles, kept in ((3, 5), (1, 2)):
        client, portal = Client(), Whole()
        TenantWorker(client, "u", scrapers=[Role(portal) for _ in range(roles)]).run({"max_jobs_per_scraper": 2})
        assert len(client.db["jobs"]) == kept


def test_himalayas_link_is_kept_as_they_ask(monkeypatch):
    link = "https://himalayas.app/companies/acme/jobs/dev?utm_source=api"
    answer = lambda _: httpx.Response(200, json={"totalCount": 1, "jobs": [{"title": "Dev", "applicationLink": link, "description": "Python"}]})
    client = Client()
    for _ in range(2):
        portal, _asked = himalayas(answer, monkeypatch)
        TenantWorker(client, "u", scrapers=[portal]).run({})
    assert [row["canonical_url"] for row in client.db["jobs"]] == [link]
