"""Datos limpios: los que entran y los que ya estaban guardados."""

from types import SimpleNamespace

import pytest

from tests.test_area_and_texts import LINK, Portal, offer, rows
from tests.test_offer_filters import Client, ago
from utils.offer_facts import REPEATED_REASON, clean_company, clean_location, clean_text, stated_mode, stated_salary, stated_years
from utils.tenant_repository import Job, TenantRepository
from utils.workflow_config import WorkflowConfig
from worker.tenant_worker import TenantWorker, analyze_job

LONG = " ".join(f"palabra{n}" for n in range(60))


@pytest.mark.parametrize("raw, clean", [
    ("Seville, Andalusia, Spain", "Sevilla, Andalucía, España"), ("San Pablo, AN, Spain", "San Pablo, Andalucía, España"), ("Bilbao, PV, ES", "Bilbao, País Vasco, España"),
    ("Spain", "España"), ("100% remoto (100% remoto)", "Remoto"), ("Madrid (100% remoto)", "Madrid (100% remoto)"), ("Sevilla (Híbrido)", "Sevilla (Híbrido)"), ("Remoto (Chile)", "Remoto (Chile)"),
    ("Cordova, Illinois, Estados Unidos", "Cordova, Illinois, Estados Unidos"), ("USA, Canada, USA timezones", "USA, Canada, USA timezones"), ("", None),
])
def test_places(raw, clean):
    assert clean_location(raw) == clean and clean_location(clean) == clean


@pytest.mark.parametrize("raw, clean", [
    ("Accenture ofertas de profesionales con experiencia:", "Accenture"), ("NTT DATA ofertas de empleo profesionales", "NTT DATA"), ("AT&amp;T  España", "AT&T España"), ("Ofertas de Trabajo SL", "Ofertas de Trabajo SL"),
])
def test_companies(raw, clean):
    assert clean_company(raw) == clean


@pytest.mark.parametrize("raw, clean", [
    ('<p style="white-space: pre">Hola</p><ul><li dir="x">Uno &amp; dos</li><li><strong>Tres</strong></li></ul>', "Hola\n\n• Uno & dos\n\n• Tres"),
    ("**¿Qué buscamos?**\n  \n\n\\* Al menos 5 años\n* C\\+\\+ y C\\#", "¿Qué buscamos?\n\n• Al menos 5 años\n• C++ y C#"),
    ("## Requisitos\nList<String> y a < b, 3 * 4", "Requisitos\nList<String> y a < b, 3 * 4"), (None, None),
])
def test_descriptions_have_no_marks_and_cleaning_twice_changes_nothing(raw, clean):
    assert clean_text(raw) == clean and clean_text(clean) == clean


@pytest.mark.parametrize("args, mode", [
    (("Sevilla (Híbrido)", "Dev remoto"), "Híbrido"), (("Remoto", "Dev"), "Remoto"), (("Madrid (Presencial)", "Dev"), "Presencial"), (("Sevilla, España", "Dev 90%teletrabajo"), "Híbrido"),
    (("Sevilla", "Remote Sensing Engineer"), ""), (("Sevilla", "Dev"), ""), (("USA", "Dev", "Remotive"), "Remoto"), (("Sevilla", "Dev", "JobSpy/indeed", True), ""), (("Sevilla", "Dev", "LinkedIn", True), "Remoto"), ((None, None), ""),
])
def test_mode_stated_by_the_portal(args, mode):
    assert stated_mode(*args) == mode


@pytest.mark.parametrize("text, years, salary", [
    ("Experiencia requerida: 3-5 años\nSalario: 24.000 € - 39.000 € Bruto/año\nTexto con 10 años", 3, (24000, 39000)), ("Experiencia requerida: Más de 5 años\nX", 5, None),
    ("Experiencia requerida: Sin experiencia\nSalario: 1.500 € Bruto/mes\nX", 0, (18000, 18000)), ("Salario: 42 € - 60 € Bruto/hora\nX", None, (87360, 124800)), ("Salario: A convenir\nX", None, None), ("Buscamos a alguien con 4 años", None, None), (None, None, None),
])
def test_facts_from_the_offer_sheet(text, years, salary):
    assert stated_years(text) == years and stated_salary(text) == salary


def test_the_portal_wins_over_the_ai():
    class Gemini:
        def analyze_offer(self, *args):
            self.args = args
            return SimpleNamespace(model_dump=lambda: {"match_score": 50, "work_mode": "Presencial", "required_experience": 9, "estimated_salary": 60000, "salary_is_estimate": True})

    gemini = Gemini()
    job = Job(title="Dev", location="Sevilla (Híbrido)", description="Experiencia requerida: 2 años\nHola", salary_min=24000, salary_max=30000)
    out = analyze_job(gemini, "cv", job, WorkflowConfig())
    assert (out["work_mode"], out["required_experience"], out["estimated_salary"], out["salary_is_estimate"]) == ("Híbrido", 2, 27000, False)
    assert gemini.args[-1] == "Sevilla (Híbrido)"


def save(client, url, title="Dev", **extra):
    TenantRepository(client, "u").upsert_job({"canonical_url": url, "title": title, "last_seen_at": ago(hours=1), **extra})


def test_saved_offers_are_corrected_too_without_touching_your_decisions():
    client = Client()
    save(client, "https://x.test/1", source="TecnoEmpleo", company="Acme", location="100% remoto (100% remoto)", description="**Hola**", status="Aplicado", analysis={"match_score": 50, "work_mode": "Presencial", "cover_letter": "Mi carta", "estimated_salary": 1})
    save(client, "https://x.test/2", "Vieja", location="Seville, Andalusia, Spain", archived=True, archive_reason="Archivado manualmente")
    TenantWorker(client, "u").run({})
    job, old = rows(client)["Dev"], rows(client)["Vieja"]
    assert (job["location"], job["description"], job["status"]) == ("Remoto", "Hola", "Aplicado")
    assert job["analysis"] == {"match_score": 50, "work_mode": "Remoto", "cover_letter": "Mi carta", "estimated_salary": 1}
    assert old["location"] == "Sevilla, Andalucía, España" and old["archive_reason"] == "Archivado manualmente"


def test_new_offers_enter_clean_with_the_facts_of_the_portal():
    client = Client()
    text = f"Experiencia requerida: 2 años\nSalario: 24.000 € - 27.000 € Bruto/año\n{LONG}"
    analyzer = lambda job, settings: analyze_job(SimpleNamespace(analyze_offer=lambda *_: SimpleNamespace(model_dump=lambda: {"match_score": 60, "work_mode": "Presencial", "required_experience": 7, "estimated_salary": 1, "salary_is_estimate": True})), "cv", job, settings)
    TenantWorker(client, "u", scrapers=[Portal(offer(1, title=" Dev  PHP ", location="100% remoto (100% remoto)"))], analyzer=analyzer, readers={"tecnoempleo.com": lambda _: (text, "open")}, sleep=lambda _: None).run({})
    job = rows(client)["Dev PHP"]
    assert (job["location"], job["salary_min"], job["salary_max"], job["raw_data"]["required_years"]) == ("Remoto", 24000, 27000, 2)
    assert (job["analysis"]["work_mode"], job["analysis"]["required_experience"], job["analysis"]["estimated_salary"]) == ("Remoto", 2, 25500)


def test_the_same_offer_in_two_portals_is_shown_once_and_comes_back():
    client = Client()
    indeed, linkedin = "https://es.indeed.com/viewjob?jk=1", "https://www.linkedin.com/jobs/view/1"
    save(client, indeed, company="Acme", description=LONG, source="JobSpy/indeed")
    save(client, linkedin, "DEV", company="ACME", description=LONG + " aviso", source="LinkedIn")
    save(client, "https://x.test/otra", company="Acme", description=LONG.replace("palabra1", "distinta"))
    save(client, "https://x.test/empresa", company="Beta", description=LONG)
    save(client, "https://x.test/corta", company="Acme", description="palabra1 palabra2")
    archived = lambda: {row["canonical_url"]: row["archive_reason"] for row in client.db["jobs"] if row["archived"]}
    TenantWorker(client, "u").run({})
    assert archived() == {indeed: REPEATED_REASON}
    TenantWorker(client, "u").run({})
    assert archived() == {indeed: REPEATED_REASON}
    next(row for row in client.db["jobs"] if row["canonical_url"] == linkedin)["sync_status"] = "closed"
    TenantWorker(client, "u").run({})
    assert archived() == {}


def test_a_copy_of_what_you_discarded_does_not_come_back():
    client = Client()
    save(client, "https://x.test/1", company="Acme", description=LONG, archived=True, archive_reason="Archivado manualmente")
    save(client, "https://x.test/2", company="Acme", description=LONG)
    TenantWorker(client, "u").run({})
    assert [row["archive_reason"] for row in client.db["jobs"]] == ["Archivado manualmente", REPEATED_REASON]


def test_offers_without_the_whole_sheet_are_analyzed_once_more():
    client, scored = Client(), []
    save(client, "https://x.test/1", analysis={"match_score": 50, "cover_letter": "Mi carta"})
    full = {"match_score": 60, "estimated_salary": 24000, "details_pending": False}
    for _ in range(2):
        TenantWorker(client, "u", analyzer=lambda job, _: scored.append(job.title) or full, checker=lambda _: {}).run({})
    assert scored == ["Dev"] and rows(client)["Dev"]["analysis"]["cover_letter"] == "Mi carta"
