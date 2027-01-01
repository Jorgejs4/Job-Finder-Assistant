"""Datos limpios: los que entran y los que ya estaban guardados."""

from types import SimpleNamespace

import pytest

from tests.test_area_and_texts import LINK, Portal, offer, rows
from tests.test_offer_filters import Client, ago
from utils.offer_facts import REPEATED_REASON, checked_requirements, checked_years, clean_company, clean_location, clean_text, hourly_in_text, hourly_pay, stated_amount, stated_mode, stated_salary, stated_years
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


@pytest.mark.parametrize("text, low, high, currency", [
    ("15–30 € por hora: tú decides", 15, 30, "€"), ("Salario: 42 € - 60 € Bruto/hora", 42, 60, "€"), ("Sueldo: 30,00€-200,00€ la hora", 30, 200, "€"), ("Tarifa: 46 €/hora.", 46, 46, "€"),
    ("Tarifa máxima: 31,40 €/hora", None, 31.4, "€"), ("Freelance contract up to 55€/hour", None, 55, "€"), ("AI Engineer | Upto $85/hr", None, 85, "$"), ("earning potential of 9.50 EUR per hour", 9.5, 9.5, "€"),
    ("ranges from $80–$110 USD per hour, based", 80, 110, "$"), ("$50–75 per hour (USD)", 50, 75, "$"), ("generally $90-$150+/hr", 90, 150, "$"), ("$32.00 – $40.00 CAD / hour", 32, 40, "CAD"),
    ("is $17 an hour and a max of 40 hours", 17, 17, "$"), ("Rate: 240-270€/day, 30-33€/hour.", 30, 33, "€"), ("según valía (30-34€h)", 30, 34, "€"), ("$75 - $120 p/hr pending", 75, 120, "$"), ("Horas extra a 12 €/hora\nPagamos 10 €/h", 10, 10, "€"),
])
def test_pay_per_hour_in_the_text(text, low, high, currency):
    assert hourly_in_text(text) == {"min": low, "max": high, "currency": currency}


@pytest.mark.parametrize("text", [
    None, "24.000 € al año", "Plus de nocturnidad: 5 €/hora", "14 €/hora extra", "Jornada de 8 horas, 1.500 €/mes", "0.1583 EUR per task", "20 horas a la semana", "Atendemos 1.200 €/hora", "Ahorra 24/7 y 40 h", "2 € / hoja",
])
def test_what_is_not_pay_per_hour(text):
    assert hourly_in_text(text) is None


def test_yearly_pay_of_the_portal_wins_over_a_loose_hourly_figure():
    text = "Hasta 50 €/h en proyectos"
    pay = lambda **extra: hourly_pay(Job(title="Dev", description=text, **extra))
    assert pay(salary_min=30000, salary_max=36000) is None and pay() == {"min": None, "max": 50, "currency": "€"} and pay(salary_min=104000)
    assert pay(raw_data={"hourly_pay": {"min": 9, "max": 12, "currency": "€"}})["max"] == 12


def test_saved_offers_get_their_hourly_pay_without_asking_gemini():
    client = Client()
    save(client, LINK(1), description="15–30 € por hora. " + LONG, salary_min=31200, salary_max=62400, analysis={"match_score": 50, "affinity": 50, "estimated_salary": 46800})
    TenantWorker(client, "u", scrapers=[]).run({"locations": ["Sevilla"]})
    assert TenantRepository(client, "u").list_jobs()[0].analysis["hourly_pay"] == {"min": 15, "max": 30, "currency": "€"}


def test_the_portal_wins_over_the_ai():
    class Gemini:
        def analyze_offer(self, *args):
            self.args = args
            return SimpleNamespace(model_dump=lambda: {"match_score": 50, "work_mode": "Presencial", "required_experience": 9, "estimated_salary": 60000, "salary_is_estimate": True, "admits_students": ""})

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
    analyzer = lambda job, settings: analyze_job(SimpleNamespace(analyze_offer=lambda *_: SimpleNamespace(model_dump=lambda: {"match_score": 60, "work_mode": "Presencial", "required_experience": 7, "estimated_salary": 1, "salary_is_estimate": True, "admits_students": ""})), "cv", job, settings)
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


def test_offers_without_analysis_keep_their_hourly_pay():
    client = Client()
    save(client, LINK(1), description="15–30 € por hora. " + LONG)
    worker = TenantWorker(client, "u")
    worker._load_saved()
    worker._keep_hourly_pay()
    assert TenantRepository(client, "u").list_jobs()[0].raw_data["shown_hourly_pay"] == {"min": 15, "max": 30, "currency": "€"}


def test_years_the_offer_does_not_give_are_not_made_up():
    assert checked_years("Product Engineer\nExperience as founder or similar role.", 5) is None
    assert checked_years("Senior Developer\nBuild things.", 5) == 5
    assert checked_years("De 3 a 5 años de experiencia.", 4) == 3
    assert checked_years("Between 3 and 5 years of experience.", 5) == 3
    assert checked_years("3-5 years", 3) == 3
    for text, years in (("At least 2+ years", 2), ("Cinco (5) años", 5), ("Experiencia mínima: 2", 2), ("3-year track record", 3), ("Tienes 5 o más años en preventa", 5), ("two to four years of Java", 2)):
        assert checked_years(text, years) == years, text
    assert checked_years("Puesto junior", 0) == 0
    assert checked_years("Mínimo un año en soporte", 1) == 1
    # La edad de la empresa o un «Senior» en el plan de carrera no son años que pida la oferta.
    assert checked_years("Admin\nCon más de 30 años de experiencia ofreciendo servicios.", 2) is None
    assert checked_years("Dev\nA twenty-five-year-old company.", 5) is None
    assert checked_years("Dev\nGrowth path → Senior Dev → Lead", 2) is None


def test_what_the_ai_says_is_checked_against_the_offer():
    text = "Dev\nAt least 3 years of Java. Salario 30.000 € - 36.000 €"
    asked = [{"text": "3 años de Java"}, {"text": "5+ años de experiencia"}, {"text": "Java"}]
    assert checked_requirements(text, asked) == [asked[0], asked[2]]
    assert checked_requirements("10 años, al menos 2 de ellos gestionando", [{"text": "2 años gestionando"}])
    assert stated_amount(text, 33000) and stated_amount("1.500 €/mes", 18000) and stated_amount("45k EUR", 45000)
    assert not stated_amount(text, 60000) and not stated_amount("$1,400/month", 16800)
