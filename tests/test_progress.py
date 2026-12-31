"""Lo que ve la web mientras se busca, y que cada búsqueda repita los mismos puestos."""

from types import SimpleNamespace

from tests.test_offer_filters import Client, ago
from tests.test_search_flow import Portal, search
from utils.tenant_repository import TenantRepository
from worker.tenant_worker import TenantWorker, stable_profile


def row(name, status, **extra):
    return {"id": name, "user_id": "u", "run_key": name, "status": status, "started_at": ago(minutes=1), "stats": {}, "errors": [], **extra}


def test_the_search_uses_the_row_the_web_left_waiting():
    client = Client()
    client.db["job_runs"] = [row("web", "queued"), row("ajena", "queued", user_id="otro")]
    search(client, Portal({"link": "https://x.test/1"}))
    assert [(run["id"], run["status"]) for run in client.db["job_runs"]] == [("web", "completed"), ("ajena", "queued")]


def test_two_searches_never_run_at_once():
    client, read = Client(), []
    client.db["job_runs"] = [row("viva", "running")]
    search(client, Portal({"link": "https://x.test/1"}, before=lambda: read.append(1)))
    assert not read and [run["status"] for run in client.db["job_runs"]] == ["running"]


def test_a_search_that_cannot_start_says_why():
    client = Client()
    client.db["job_runs"] = [row("web", "queued")]
    TenantRepository(client, "u").fail_queued("El CV se descargó, pero no contiene texto extraíble.")
    assert client.db["job_runs"][0]["status"] == "failed" and "CV" in client.db["job_runs"][0]["errors"][0]


def watched(client, **extra):
    seen, ticks = [], iter(range(0, 10_000, 10))
    worker = TenantWorker(client, "u", analyzer=lambda *_: {"match_score": 50, "estimated_salary": 1, "required_experience": 1}, clock=lambda: next(ticks), **extra)
    update = worker.repo.update_run
    worker.repo.update_run = lambda run_id, updates: (seen.append(updates["stats"]["progress"]) if "stats" in updates else None, update(run_id, updates))
    return worker, seen


def test_progress_goes_through_every_phase_and_is_gone_at_the_end():
    client = Client()
    offers = [Portal({"link": f"https://x.test/{n}", "title": f"Dev {n}", "source": "Indeed"}) for n in range(3)]
    worker, seen = watched(client, scrapers=offers, profile={"key": "k", "roles": ["Dev"], "profession": "p"})
    public = worker.run({})
    assert list(dict.fromkeys(step["phase"] for step in seen)) == ["portals", "review", "analyze"]
    assert max(step["found"] for step in seen) == 3 and seen[-1] == {"phase": "analyze", "done": 3, "total": 3, "found": 0}
    stats = client.db["job_runs"][0]["stats"]
    assert "progress" not in stats and stats["new"] == 3 and stats["profile"]["roles"] == ["Dev"]
    assert public == {"found": 3, "analyzed": 3, "cached": 0, "new": 3, "errors": 0}  # Sin puestos: va al registro público.


def test_a_failed_notice_does_not_stop_the_search():
    client = Client()
    worker, _ = watched(client, scrapers=[Portal({"link": "https://x.test/1"})])

    def broken(*_):
        raise RuntimeError("sin red")

    worker.repo.update_run = broken
    worker.run({})
    assert client.db["job_runs"][0]["status"] == "completed"


def test_new_offers_you_will_not_see_are_not_announced():
    client = Client()
    search(client, Portal({"link": "https://x.test/1", "title": "Backend"}, {"link": "https://x.test/2", "title": "Senior Backend"}))
    assert client.db["job_runs"][0]["stats"]["new"] == 2
    client = Client()
    portal = Portal({"link": "https://x.test/1", "title": "Backend"}, {"link": "https://x.test/2", "title": "Senior Backend"})
    TenantWorker(client, "u", scrapers=[portal], analyzer=lambda *_: {"match_score": 50, "estimated_salary": 1}).run({"max_offer_experience": 2})
    assert client.db["job_runs"][0]["stats"]["new"] == 1


def test_the_same_cv_always_searches_the_same_roles():
    client, asked = Client(), []

    class Gemini:
        def analyze_cv(self, _text):
            asked.append(1)
            return SimpleNamespace(recommended_roles=[f"Puesto {len(asked)}"], summary="", key_skills=[])

    repo = TenantRepository(client, "u")
    first = stable_profile(repo, Gemini(), "cv", None)
    TenantWorker(client, "u", scrapers=[Portal()], profile=first).run({})
    assert stable_profile(repo, Gemini(), "cv", None) == first and len(asked) == 1
    assert stable_profile(repo, Gemini(), "otro cv", None)["roles"] == ["Puesto 2"]


def test_roles_guessed_without_gemini_are_not_kept():
    client = Client()

    def fail(_text):
        raise RuntimeError("cuota")

    profile = stable_profile(TenantRepository(client, "u"), SimpleNamespace(analyze_cv=fail), "cv", {"experience": [{"role": "Camarero"}]})
    TenantWorker(client, "u", scrapers=[Portal()], profile=profile).run({})
    assert profile["roles"] == ["Camarero"] and "profile" not in client.db["job_runs"][0]["stats"]
