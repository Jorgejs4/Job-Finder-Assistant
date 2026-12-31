from types import SimpleNamespace

from utils.gemini_client import OfferAnalysis, Requirement
from utils.tenant_repository import Job
from utils.workflow_config import WorkflowConfig
from worker.tenant_worker import TenantWorker, _hash, ANALYSIS_RULES, analyze_job, proven


class FakeGemini:
    """Falla si se llama a cualquier método que no sea el previsto."""

    def __init__(self, **values):
        self.calls, self.values = 0, values

    def analyze_offer(self, *_):
        self.calls += 1
        return OfferAnalysis(**{"match_score": 80, "tech_stack": ["Python"], "work_mode": "Remoto", "estimated_salary": 30000, "salary_is_estimate": True, "required_experience": 2, "tailored_advice": "Destaca Python", "requirements": [], **self.values})


class FakeRepo:
    def __init__(self, jobs):
        self.jobs, self.saved, self.stats = jobs, {}, None

    def start_run(self, _key):
        return SimpleNamespace(id="run")

    def update_run(self, _id, _updates):
        pass

    def list_jobs(self, include_archived=False):
        return self.jobs

    def save_analysis_cache(self, job_id, content_hash, analysis_hash, analysis):
        self.saved[job_id] = analysis

    def finish_run(self, _id, **values):
        self.stats = values["stats"]


SETTINGS = WorkflowConfig(reanalyze=True)


def make_job(analysis):
    job = Job(id="j1", title="Backend", company="Acme", description="Python", canonical_url="https://x.test/1", analysis=analysis)
    job.content_hash = _hash({"title": job.title, "company": job.company, "description": job.description, "url": job.canonical_url})
    return job


def run(job, gemini):
    worker = TenantWorker(None, "u1", analyzer=lambda j, s: analyze_job(gemini, "cv", j, s))
    worker.repo = FakeRepo([job])
    worker.run(SETTINGS)
    return worker.repo


def test_one_call_brings_everything():
    gemini = FakeGemini()
    out = analyze_job(gemini, "cv", make_job({}), SETTINGS)
    assert gemini.calls == 1 and out["match_score"] == 80 and out["tailored_advice"] and out["required_experience"] == 2


def test_unknown_experience_is_not_a_number():
    assert analyze_job(FakeGemini(required_experience=-1), "cv", make_job({}), SETTINGS)["required_experience"] is None


def test_pending_details_are_retried_and_old_documents_kept():
    repo = run(make_job({"match_score": 70, "details_pending": True, "cover_letter": "Hola"}), FakeGemini())
    assert repo.saved["j1"]["cover_letter"] == "Hola"
    assert repo.saved["j1"]["match_score"] == 80
    assert repo.saved["j1"]["details_pending"] is False


def test_old_analysis_is_untouched():
    gemini = FakeGemini()
    repo = run(make_job({"match_score": 70, "cover_letter": "Hola"}), gemini)
    assert repo.saved == {} and gemini.calls == 0 and repo.stats["cached"] == 1


CV = """Prácticas en Acme (2025 - 2026)
- Desarrollé una API REST con Python, FastAPI y PostgreSQL para 3 equipos.
Inglés B2"""


def requirement(evidence, text="Python", essential=True, missing="", needs="otro", shows="otro"):
    return Requirement(text=text, essential=essential, needs=needs, evidence=evidence, shows=shows, missing=missing).model_dump()


def test_a_requirement_is_met_only_with_words_from_the_cv():
    cases = {
        "Inglés B2": True, "inglés b2.": True,
        "Desarrollé una API REST con Python, FastAPI y PostgreSQL": True,
        "Desarrollé API REST con Python, FastAPI y PostgreSQL para 3 equipos": True,  # Se salta una palabra.
        "": False, "Inglés C1": False, "Inglés B": False, "3 años con Python": False,
        "Desarrollé microservicios con Java, Spring y PostgreSQL en 5 equipos": False,
    }
    assert {evidence: proven([requirement(evidence)], CV)[0]["met"] for evidence in cases} == cases
    assert proven([requirement("Inglés C1")], CV)[0]["evidence"] == ""


def test_a_requirement_with_a_missing_part_is_not_met():
    half = proven([requirement("Inglés B2", missing="nivel C1", text="Inglés C1")], CV)[0]
    assert (half["met"], half["evidence"], half["missing"]) == (False, "Inglés B2", "nivel C1")
    assert proven([requirement("Inglés B2", missing="Nada.")], CV)[0]["met"]
    invented = proven([requirement("Inglés C1", missing="nivel C2")], CV)[0]  # Sin frase real no se enseña nada.
    assert (invented["met"], invented["evidence"], invented["missing"]) == (False, "", "")


def test_a_requirement_needs_the_level_the_offer_asks_for():
    def missing(needs, shows, part=""):
        item = proven([requirement("Inglés B2", needs=needs, shows=shows, missing=part)], CV)[0]
        assert item["met"] == (not item["missing"])
        return item["missing"]

    levels = ["conocimiento", "experiencia", "estudios", "titulo", "otro"]
    accepted = {needs: [shows for shows in levels if not missing(needs, shows)] for needs in levels}
    assert accepted == {"conocimiento": levels, "experiencia": ["experiencia"], "estudios": ["estudios", "titulo"], "titulo": ["titulo"], "otro": levels}
    assert missing("titulo", "estudios") == "tener el título terminado"
    assert missing("experiencia", "conocimiento", "Docker") == "Docker"  # Lo concreto dice más que el nivel.


def test_requirements_are_not_repeated_or_empty():
    items = [requirement("Inglés B2", text="Inglés B2"), requirement("", text="inglés  b2."), requirement("", text=" ")]
    assert [item["text"] for item in proven(items, CV)] == ["Inglés B2"]


def test_old_analyses_get_what_they_lack_once():
    def search(job, gemini):
        worker = TenantWorker(None, "u1", analyzer=lambda j, s: analyze_job(gemini, "cv", j, s), rules=ANALYSIS_RULES)
        worker.repo = FakeRepo([job])
        worker.run(WorkflowConfig(max_offer_experience=2, reanalyze=True))

    gemini, job = FakeGemini(), make_job({"match_score": 70, "cover_letter": "Hola"})
    search(job, gemini)
    assert gemini.calls == 1 and job.analysis["requirements"] == [] and job.analysis["cover_letter"] == "Hola"
    search(job, gemini)
    search(make_job({"match_score": 70, "required_experience": 7}), gemini)  # No la vas a ver: no gasta cuota.
    assert gemini.calls == 1
