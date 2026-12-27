"""Texto completo de TecnoEmpleo y filtro de zona de cada búsqueda."""

from types import SimpleNamespace

import pytest

from scrapers.tecnobs_scraper import TecnoJobsScraper
from tests.test_offer_filters import Client, ago
from utils.gemini_client import GeminiClient
from utils.offer_rules import AREA_REASON, is_remote_job, required_years, workplace
from utils.tenant_repository import TenantRepository
from worker.tenant_worker import TEXTS, TenantWorker

LINK = "https://www.tecnoempleo.com/dev-acme/java/rf-{}".format
PAGE = """<ul><li class="list-item"><span class="float-end"> 3-5 años </span><span>Experiencia</span></li></ul>
<div itemprop="description"><p>Buscamos a alguien.</p><p>Con ganas.</p></div><a href="#apply">Inscribirme</a>"""


class Portal:
    def __init__(self, *offers):
        self.offers = offers

    def scrape_jobs(self, *_):
        return [dict(offer) for offer in self.offers]


def offer(n, **extra):
    return {"link": LINK(n), "title": f"Dev {n}", "source": "TecnoEmpleo", "location": "Sevilla", "description": "", **extra}


def rows(client):
    return {row["title"]: row for row in client.db["jobs"]}


def save(client, title, **extra):
    TenantRepository(client, "u").upsert_job({"canonical_url": f"https://jobs.test/{title}", "title": title, "last_seen_at": ago(hours=1), **extra})


@pytest.mark.parametrize("status, body, expected", [
    (200, PAGE, ("Experiencia requerida: 3-5 años\nBuscamos a alguien.\nCon ganas.", "open")), (404, "", ("", "closed")), (403, PAGE, ("", "unknown")),
])
def test_tecnoempleo_reads_the_whole_offer(status, body, expected):
    portal = TecnoJobsScraper()
    portal.client = SimpleNamespace(get=lambda url: SimpleNamespace(status_code=status, url=url, text=body))
    assert portal.read_offer(LINK(1)) == expected
    assert expected[1] != "open" or required_years("Dev", expected[0]) == 3


def test_short_saved_texts_are_completed_and_scored_again():
    client, scored = Client(), []
    full = "Texto entero de la oferta.\n" * 19 + "Fin."
    short = {"source": "TecnoEmpleo", "description": "Resumen. " * 30, "last_seen_at": ago(hours=1), "analysis": {"match_score": 75, "required_experience": 5}, "content_hash": "viejo"}
    for n in (1, 2, 3):  # La 1 vuelve a salir, la 2 no y la 3 la archivaste tú.
        TenantRepository(client, "u").upsert_job({"canonical_url": LINK(n), "title": f"Dev {n}", **short, "archived": n == 3, "archive_reason": "Archivado manualmente" if n == 3 else None})
    read = []

    def search():
        analyzer = lambda job, _settings: scored.append((job.title, job.description)) or {"match_score": 40, "required_experience": 1, "estimated_salary": 1}
        TenantWorker(client, "u", scrapers=[Portal(offer(1))], analyzer=analyzer, checker=lambda jobs: {}, sleep=lambda _: None,
                     readers={"tecnoempleo.com": lambda url: read.append(url) or (full, "open")}).run({"max_offer_experience": 2})

    search()
    assert sorted(scored) == [("Dev 1", full), ("Dev 2", full)] and read == [LINK(1), LINK(2)]
    assert rows(client)["Dev 1"]["analysis"]["match_score"] == 40 and rows(client)["Dev 3"]["description"] == short["description"]
    search()  # La lista llega otra vez sin texto: ni se pierde el guardado ni se repite nada.
    assert len(scored) == len(read) == 2 and rows(client)["Dev 1"]["description"] == full


def test_each_portal_has_its_own_limit_and_stops_when_blocked():
    client, read = Client(), []
    offers = [offer(n) for n in range(5)] + [{"link": f"https://www.linkedin.com/jobs/view/{n}", "title": f"L{n}", "source": "LinkedIn", "description": ""} for n in range(2)]
    reader = lambda url: read.append(url) or (("", "unknown") if "tecnoempleo" in url else ("Texto. " * 60, "open"))
    TenantWorker(client, "u", scrapers=[Portal(*offers)], readers=dict.fromkeys(TEXTS, reader), sleep=lambda _: None).run({})
    assert len([url for url in read if "tecnoempleo" in url]) == 3 and set(rows(client)) == {"L0", "L1"}


def area(client, far, locations=("Sevilla",), asked=None):
    def judge(wanted, places):
        if asked is not None:
            asked.append((wanted, places))
        return {index for index, place in enumerate(places) if place in far}

    TenantWorker(client, "u", far_places=judge).run({"locations": list(locations)})


def test_every_search_archives_what_is_far_and_respects_your_decisions():
    client, asked = Client(), []
    save(client, "lejos", location="Madrid")
    save(client, "cerca", location="Camas, Andalusia, Spain")
    save(client, "tuya", location="Sevilla (Híbrido)")
    save(client, "remota", location="Madrid (100% remoto)")
    save(client, "remota por texto", location="Madrid", description="El puesto es 100% remoto.")
    save(client, "candidatura", location="Madrid", status="Aplicado")
    save(client, "a mano", location="Sevilla", archived=True, archive_reason="Archivado manualmente")
    area(client, {"Madrid"}, asked=asked)
    assert asked == [(["Sevilla"], ["Camas, Andalucía, España", "Madrid"])]
    assert {name for name, row in rows(client).items() if row["archived"]} == {"lejos", "a mano"}
    assert rows(client)["lejos"]["archive_reason"] == AREA_REASON
    area(client, set(), locations=("Sevilla", "Madrid"))
    assert {name for name, row in rows(client).items() if row["archived"]} == {"a mano"}


def test_nothing_moves_when_gemini_fails():
    client = Client()
    save(client, "lejos", location="Madrid")
    save(client, "antes", location="Lugo", archived=True, archive_reason=AREA_REASON)

    def broken(*_):
        raise RuntimeError("cuota")

    TenantWorker(client, "u", far_places=broken).run({"locations": ["Sevilla"]})
    assert {name: row["archived"] for name, row in rows(client).items()} == {"lejos": False, "antes": True}


@pytest.mark.parametrize("title, location, text, remote", [
    ("Dev", "Remoto", "", True), ("Dev - Remote", "Madrid", "", True), ("Dev", "Worldwide", "", True), ("Dev", "Madrid", "Fully remote role", True),
    ("Dev 40 % Remoto", "Madrid", "", False), ("Dev", "Madrid (Híbrido)", "Puesto remoto", False), ("Dev", "Madrid", "Soporte a clientes en remoto", False), ("Dev", None, None, False),
])
def test_when_an_offer_is_remote(title, location, text, remote):
    assert is_remote_job(title, location, text) is remote


def test_every_place_gets_its_distance_and_skipped_ones_are_asked_again():
    places, asked = ["Camas", "Madrid", "Almería (Híbrido)", "Singapur", "Sitio raro"], []
    answers = [{0: 15, 1: 320, 4: -1, 77: 500}, {2: 250, 3: 9999, 0: 9999}]
    gemini = GeminiClient.__new__(GeminiClient)

    def generate(prompt, schema):
        asked.append([place in prompt for place in places])
        return schema(places=[{"number": number, "minutes": minutes} for number, minutes in answers[len(asked) - 1].items()])

    gemini._generate = generate
    assert gemini.far_places(["Sevilla"], places) == {1, 2, 3}
    assert asked == [[True] * 5, [False, False, True, True, False]]


@pytest.mark.parametrize("title, place", [
    ("Ingeniería de Procesos | Cádiz (Inglés alto)", "Cádiz, España"), ("Support Agent in Malaga, Spain", "Málaga, España"), ("Cloud - A Coruña, Vigo o Sevilla", "Sevilla"),
    ("Programador Leonés", "Sevilla"), ("Dev", "Sevilla"),
])
def test_the_title_says_where_the_job_is(title, place):
    assert workplace(title, "Sevilla", ["Sevilla"]) == place


def test_an_offer_whose_title_names_a_far_city_is_archived():
    client = Client()
    save(client, "Técnico - Málaga", location="Sevilla, Andalucía, España")
    save(client, "Técnico - Málaga o Sevilla", location="Sevilla, Andalucía, España")
    area(client, {"Málaga, España"})
    assert [title for title, row in rows(client).items() if row["archived"]] == ["Técnico - Málaga"]
