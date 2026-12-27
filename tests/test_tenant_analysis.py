from types import SimpleNamespace

from utils.gemini_client import OfferAnalysis
from utils.tenant_repository import Job
from utils.workflow_config import WorkflowConfig
from worker.tenant_worker import TenantWorker, _hash, analyze_job


class FakeGemini:
    """Falla si se llama a cualquier método que no sea el previsto."""

    def __init__(self, **values):
        self.calls, self.values = 0, values

    def analyze_offer(self, *_):
        self.calls += 1
        return OfferAnalysis(**{"match_score": 80, "tech_stack": ["Python"], "work_mode": "Remoto", "estimated_salary": 30000, "salary_is_estimate": True, "required_experience": 2, "tailored_advice": "Destaca Python", **self.values})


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
