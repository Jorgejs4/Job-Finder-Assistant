"""Ofertas que pegas en la web: se analizan solas y no caducan."""

from datetime import datetime, timedelta, timezone

from tests.test_tenant_analysis import FakeGemini, FakeRepo
from utils.tenant_repository import Job
from utils.workflow_config import WorkflowConfig
from worker.tenant_worker import TenantWorker, analyze_job
from worker.availability import OWN_SOURCE, is_available


def test_pasted_offer_does_not_expire_but_can_close():
    old = (datetime.now(timezone.utc) - timedelta(days=30)).isoformat()
    job = Job(source=OWN_SOURCE, canonical_url="propia:1", last_seen_at=old)
    assert is_available(job)
    job.sync_status = "closed"
    assert not is_available(job)


def test_offer_id_is_accepted():
    assert WorkflowConfig.from_mapping({"offer_id": "abc"}).offer_id == "abc"


def test_offer_id_analyzes_only_that_offer_even_outside_your_years():
    pasted = Job(id="j1", source=OWN_SOURCE, title="Backend", canonical_url="propia:1", description="Python", status="Interesado", raw_data={"required_years": 9})
    other = Job(id="j2", title="Otra", canonical_url="https://x.test/2", description="Python")
    gemini = FakeGemini()
    repo = FakeRepo([pasted, other])
    repo.get_job = lambda job_id: next(job for job in repo.jobs if job.id == job_id)
    notices = []
    worker = TenantWorker(None, "u1", analyzer=lambda job, config: analyze_job(gemini, "cv", job, config), notifier=lambda *_: notices.append(1))
    worker.repo = repo
    worker.run(WorkflowConfig(offer_id="j1", max_offer_experience=2))
    assert list(repo.saved) == ["j1"] and gemini.calls == 1 and not notices
