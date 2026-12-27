"""Profesión, experiencia y disponibilidad de las ofertas."""

from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest

from tests.test_multitenant import FakeClient as BaseClient, FakeQuery
from utils.offer_rules import OFF_PROFILE_REASON, outside_experience, required_years
from utils.tenant_repository import Job, TenantRepository
from utils.workflow_config import WorkflowConfig
from worker.availability import COOLDOWN, MAX_WAITS, check_jobs, classify, is_available, portal
from worker.tenant_worker import TenantWorker, _expand_search_roles, analyze_job, search_profile

NOW = datetime.now(timezone.utc)
ago = lambda **kwargs: (NOW - timedelta(**kwargs)).isoformat()


class Query(FakeQuery):
    ids = None

    def in_(self, _key, ids):
        self.ids = ids
        return self

    def execute(self):
        if self.operation != "update":
            return super().execute()
        changed = [
            row for row in self.db.setdefault(self.table_name, [])
            if (self.ids is None or row["id"] in self.ids) and all(row.get(key) == value for key, value in self.filters)
        ]
        for row in changed:
            row.update(self.payload)
        return SimpleNamespace(data=[row.copy() for row in changed])


class Client(BaseClient):
    def table(self, name):
        return Query(self.db, name)


@pytest.mark.parametrize("title, text, years", [
    ("Backend", "Mínimo 3 años de experiencia", 3), ("Backend", "al menos 2 años", 2), ("Dev", "5+ years with Java", 5),
    ("Dev", "Experiencia mínima de 3-5 años", 3), ("Dev", "At least 4 years", 4),
    ("Dev", "Somos una empresa con 20 años de experiencia", None), ("Dev", "Contamos con 10 años de experiencia", None),
    ("Dev", "Mínimo 5 años de Java y al menos 2 años de React", None),
    ("Senior Python Developer", "", 5), ("Desarrollador Junior", None, 0), ("Junior/Senior Developer", "", None), ("Dev", "", None),
])
def test_required_years_only_trusts_requirements(title, text, years):
    assert required_years(title, text) == years


def test_unknown_experience_is_never_outside():
    assert [outside_experience(y, 1, 3) for y in (None, -1, 0, 1, 3, 4)] == [False, False, True, False, False, True]
    assert not outside_experience(12, None, None)


def test_experience_range_is_validated_and_keeps_the_analysis_cache():
    with pytest.raises(ValueError):
        WorkflowConfig(min_offer_experience=5, max_offer_experience=2)
    assert WorkflowConfig(max_offer_experience=2).analysis_hash() == WorkflowConfig().analysis_hash()


@pytest.mark.parametrize("status, url, body, state", [
    (404, "https://x", "", "closed"), (200, "https://x", '{"@type":"JobPosting"}', "unknown"),
    (200, "https://x", '<a href="#apply">', "open"), (200, "https://x", '<input value="Inscribirme a Oferta">', "open"),
    (200, "https://x", '<button onclick="processApplyClick(this)">', "open"), (200, "https://x", '<a data-tracking-control-name="public_jobs_apply-link-onsite">', "open"),
    (200, "https://x", "<a href=\"#apply\"> <b>No longer accepting applications</b>", "closed"),
    (200, "https://x", "<title>Captcha</title>", "unknown"), (429, "https://x", "", "unknown"), (503, "https://x", "JobPosting", "unknown"),
    (200, "https://es.linkedin.com/jobs?trk=expired_jd_redirect", "", "closed"),
])
def test_only_clear_answers_close_an_offer(status, url, body, state):
    assert classify(status, url, body) == state


def test_only_known_portals_are_opened():
    assert portal("https://es.linkedin.com/jobs/view/1") == "linkedin.com"
    for url in ("https://es.indeed.com/viewjob?jk=1", "https://linkedin.com.evil.test/1", "http://remotive.com/1", "https://remotive.com:8443/1", "//www.infojobs.net/x", ""):
        assert portal(url) is None


def saved(number, **extra):
    return Job(**{"id": str(number), "title": f"Dev {number}", "canonical_url": f"https://remotive.com/{number}", "last_seen_at": ago(days=1), **extra})


def test_checker_orders_skips_and_stops_when_blocked():
    opened = []

    def fetch(url):
        opened.append(url[-1])
        return (429, url, "")

    jobs = [
        saved(1, analysis={"match_score": 10}), saved(2, analysis={"match_score": 90}), saved(3, last_seen_at=ago(days=60), analysis={"match_score": 99}),
        saved(4, last_seen_at=ago(hours=1)), saved(5, sync_status="closed"), saved(6, archived=True), saved(7, last_seen_at=ago(days=60)),
    ]
    jobs.append(saved(8, last_seen_at=None))
    slept = []
    assert check_jobs(jobs, fetch=fetch, sleep=slept.append) == {}
    assert opened == ["2"] * (1 + MAX_WAITS) + ["1", "8"] and slept.count(COOLDOWN) == MAX_WAITS


def test_checker_reports_open_and_closed():
    answers = {"1": (200, "", 'href="#apply"'), "2": (404, "", "")}
    assert check_jobs([saved(1), saved(2)], fetch=lambda url: answers[url[-1]], sleep=lambda _: None) == {"1": "open", "2": "closed"}


def test_available_needs_a_recent_sighting():
    assert is_available(saved(1)) and not is_available(saved(1, last_seen_at=ago(days=3)))
    assert not is_available(saved(1, last_seen_at=None)) and not is_available(saved(1, sync_status="closed"))
    # Si no se puede abrir la oferta, dejar de salir en el buscador basta para no enseñarla.
    gone = {"sync_status": "missing", "last_seen_at": ago(hours=1)}
    assert is_available(saved(1, **gone)) and not is_available(saved(1, canonical_url="https://www.infojobs.net/x", **gone))


def test_being_listed_does_not_prove_that_an_offer_is_open():
    client = Client()
    link = "https://remotive.com/{}".format
    TenantRepository(client, "u").upsert_job({"canonical_url": link(1), "title": "Cerrada", "sync_status": "closed", "last_seen_at": ago(hours=1)})

    class Portal:
        def scrape_jobs(self, *_):
            return [{"link": link(n), "title": title, "source": "Remotive", "description": "x"} for n, title in ((1, "Cerrada"), (2, "Abierta"), (3, "Sin saber"))]

    analyzed, asked = [], []

    def checker(jobs):
        asked.extend((job.title, job.last_seen_at) for job in jobs)
        return {job.id: {"Cerrada": "closed", "Abierta": "open"}[job.title] for job in jobs if job.title != "Sin saber"}

    analyzer = lambda job, _settings: analyzed.append(job.title) or {"match_score": 50}
    TenantWorker(client, "u", scrapers=[Portal()], analyzer=analyzer, checker=checker).run({})
    assert sorted(asked) == [("Abierta", None), ("Cerrada", None), ("Sin saber", None)]
    assert analyzed == ["Abierta"] and rows(client)["Cerrada"]["sync_status"] == "closed"


def test_a_search_cut_halfway_does_not_hide_what_it_did_not_reach():
    client = Client()
    for name in ("A", "B"):
        TenantRepository(client, "u").upsert_job({"canonical_url": f"https://jobs.test/{name}", "title": name, "source": "Test", "last_seen_at": ago(hours=1)})
    cut = Scraper("A")
    cut.blocked = {"Test": "captcha"}
    TenantWorker(client, "u", scrapers=[cut]).run({})
    assert rows(client)["B"]["sync_status"] == "active"
    TenantWorker(client, "u", scrapers=[Scraper("A")]).run({})
    assert rows(client)["B"]["sync_status"] == "missing"


class Scraper:
    def __init__(self, *titles):
        self.titles = titles

    def scrape_jobs(self, *_):
        return [{"link": f"https://jobs.test/{title}", "title": title, "source": "Test", "description": ""} for title in self.titles]


def worker(client, *titles, off=lambda titles: {i for i, t in enumerate(titles) if "Camarero" in t}, key="cv-1", analyzed=None, **extra):
    analyzer = lambda job, _settings: (analyzed.append(job.title) if analyzed is not None else None) or {"match_score": 50}
    return TenantWorker(client, "u", scrapers=[Scraper(*titles)], analyzer=analyzer, off_profile=off, profile_key=key, **extra)


def rows(client):
    return {row["title"]: row for row in client.db["jobs"]}


def test_new_offers_from_another_profession_are_not_saved_nor_analyzed():
    client, analyzed = Client(), []
    worker(client, "Backend", "Camarero", analyzed=analyzed).run({})
    assert set(rows(client)) == {"Backend"} and analyzed == ["Backend"]
    assert rows(client)["Backend"]["profile_key"] == "cv-1"


def test_offers_are_kept_when_gemini_fails():
    def broken(_titles):
        raise RuntimeError("cuota")

    client = Client()
    worker(client, "Backend", "Camarero", off=broken).run({})
    assert set(rows(client)) == {"Backend", "Camarero"} and not rows(client)["Camarero"].get("profile_key")


def test_saved_offers_are_archived_and_return_when_the_cv_changes():
    client = Client()
    repo = TenantRepository(client, "u")
    for title, extra in {"Camarero": {}, "Camarero mío": {"status": "Aplicado"}, "Camarero a mano": {"archived": True, "archive_reason": "Archivado manualmente"}}.items():
        repo.upsert_job({"canonical_url": f"https://jobs.test/{title}", "title": title, "last_seen_at": ago(days=1), **extra})
    worker(client).run({})
    assert rows(client)["Camarero"]["archive_reason"] == OFF_PROFILE_REASON
    assert not rows(client)["Camarero mío"]["archived"]
    worker(client, off=lambda _titles: set(), key="cv-2").run({})
    assert rows(client)["Camarero"]["archived"] is False
    assert rows(client)["Camarero a mano"]["archived"] is True


def test_closed_offers_are_not_analyzed_and_reopen_when_seen_again():
    client, analyzed = Client(), []
    TenantRepository(client, "u").upsert_job({"canonical_url": "https://jobs.test/Backend", "title": "Backend", "last_seen_at": ago(days=1)})
    worker(client, checker=lambda jobs: {job.id: "closed" for job in jobs}, analyzed=analyzed).run({"reanalyze": True})
    assert rows(client)["Backend"]["sync_status"] == "closed" and analyzed == []
    worker(client, "Backend", analyzed=analyzed).run({})
    assert rows(client)["Backend"]["sync_status"] == "active" and analyzed == ["Backend"]


def test_offers_outside_the_range_are_saved_without_analysis():
    client, analyzed = Client(), []
    worker(client, "Senior Backend", "Backend", analyzed=analyzed).run({"max_offer_experience": 3})
    assert set(rows(client)) == {"Senior Backend", "Backend"} and analyzed == ["Backend"]


def test_profile_comes_from_the_cv_when_gemini_fails():
    def fail(_text):
        raise RuntimeError("cuota")

    roles, profession = search_profile(SimpleNamespace(analyze_cv=fail), "cv", {"experience": [{"role": "Camarero"}], "summary": "Sala"})
    assert roles == ["Camarero"] and "Sala" in profession
    assert search_profile(SimpleNamespace(analyze_cv=fail), "cv", None)[0] == [] and _expand_search_roles([]) == []


def test_unknown_experience_from_gemini_is_not_a_number():
    dump = lambda **values: SimpleNamespace(model_dump=lambda: values)
    gemini = SimpleNamespace(match_offer=lambda *a: dump(match_score=80), match_details=lambda *a: dump(required_experience=-1))
    assert analyze_job(gemini, "cv", Job(title="Dev"), WorkflowConfig())["required_experience"] is None


def test_the_search_ends_when_gemini_stops_answering():
    client, tried = Client(), []

    def exhausted(job, _settings):
        tried.append(job.title)
        if job.title in ("O0", "O2"):
            return {"match_score": 50}
        if job.title == "O4":
            return {"match_score": 50, "details_pending": True}
        raise RuntimeError("429")

    TenantWorker(client, "u", scrapers=[Scraper(*(f"O{n}" for n in range(9)))], analyzer=exhausted).run({})
    run = client.db["job_runs"][0]
    assert tried == ["O0", "O1", "O2", "O3", "O4", "O5"] and run["status"] == "completed"
    assert run["errors"][-1] == "Gemini ha dejado de responder: 3 ofertas esperan a la próxima búsqueda"
