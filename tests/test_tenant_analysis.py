from types import SimpleNamespace

from utils.tenant_repository import Job
from utils.workflow_config import WorkflowConfig
from worker.tenant_worker import TenantWorker, _hash, analyze_job


class Result(SimpleNamespace):
    def model_dump(self):
        return dict(self.__dict__)


class FakeGemini:
    """Falla si se llama a cualquier método que no sea uno de los dos previstos."""

    def __init__(self, details_error=None):
        self.calls, self.details_error = [], details_error

    def match_offer(self, *args, **kwargs):
        self.calls.append("match_offer")
        return Result(match_score=80, tech_stack=["Python"])

    def match_details(self, *args, **kwargs):
        self.calls.append("match_details")
        if self.details_error:
            raise self.details_error
        return Result(estimated_salary=30000, salary_is_estimate=True, tailored_advice="Destaca Python")


class FakeRepo:
    def __init__(self, jobs, hit=None):
        self.jobs, self.hit, self.saved, self.stats = jobs, hit, {}, None

    def get_profile(self):
        return None

    def create_run(self, run):
        return SimpleNamespace(id="run")

    def list_jobs(self, include_archived=False):
        return self.jobs

    def find_cached_analysis(self, *_):
        return self.hit

    def save_analysis_cache(self, job_id, content_hash, analysis_hash, analysis):
        self.saved[job_id] = analysis

    def finish_run(self, _id, **values):
        self.stats = values["stats"]


SETTINGS = WorkflowConfig(reanalyze=True)


def make_job(analysis):
    job = Job(id="j1", title="Backend", company="Acme", description="Python", canonical_url="https://x.test/1", analysis=analysis)
    job.content_hash = _hash({"title": job.title, "company": job.company, "description": job.description, "url": job.canonical_url})
    job.analysis_hash = SETTINGS.analysis_hash()
    return job


def run(job, gemini, hit=None):
    worker = TenantWorker(None, "u1", analyzer=lambda j, s: analyze_job(gemini, "cv", j, s))
    worker.repo = FakeRepo([job], hit)
    worker.run(SETTINGS)
    return worker.repo


def test_analysis_makes_two_calls():
    gemini = FakeGemini()
    out = analyze_job(gemini, "cv", make_job({}), SETTINGS)
    assert gemini.calls == ["match_offer", "match_details"]
    assert out["match_score"] == 80 and out["tailored_advice"] and out["details_pending"] is False


def test_score_survives_when_details_fail():
    out = analyze_job(FakeGemini(RuntimeError("cuota")), "cv", make_job({}), SETTINGS)
    assert out["match_score"] == 80 and out["details_pending"] is True


def test_pending_details_are_retried_and_old_documents_kept():
    repo = run(make_job({"match_score": 70, "details_pending": True, "cover_letter": "Hola"}), FakeGemini())
    assert repo.saved["j1"]["cover_letter"] == "Hola"
    assert repo.saved["j1"]["match_score"] == 80
    assert repo.saved["j1"]["details_pending"] is False


def test_old_analysis_is_untouched():
    gemini = FakeGemini()
    repo = run(make_job({"match_score": 70, "cover_letter": "Hola"}), gemini)
    assert repo.saved == {} and gemini.calls == [] and repo.stats["cached"] == 1


def test_pending_cache_hit_is_not_reused():
    job = make_job({"details_pending": True})
    repo = run(job, FakeGemini(), hit=job)
    assert repo.saved["j1"]["details_pending"] is False
