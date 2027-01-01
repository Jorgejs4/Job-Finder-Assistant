from datetime import datetime, timezone
from types import SimpleNamespace

from utils.gemini_client import OfferAnalysis, Requirement
from utils.tenant_repository import Job
from utils.workflow_config import WorkflowConfig
from worker.tenant_worker import TenantWorker, _hash, ANALYSIS_RULES, LOW_SCORE, analyze_job, proven, study_levels, with_score


class FakeGemini:
    """Falla si se llama a cualquier método que no sea el previsto."""

    def __init__(self, **values):
        self.calls, self.values = 0, values

    def analyze_offer(self, *_):
        self.calls += 1
        return OfferAnalysis(**{"match_score": 80, "tech_stack": ["Python"], "work_mode": "Remoto", "estimated_salary": 30000, "salary_is_estimate": True, "required_experience": 2, "summary": "Resumen", "tailored_advice": "Destaca Python", "admits_students": "", "requirements": [], **self.values})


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
    job = Job(id="j1", title="Backend", company="Acme", description="Python, 2 años", canonical_url="https://x.test/1", analysis=analysis)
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
    def missing(needs, shows, part="", students=False):
        item = proven([requirement("Inglés B2", text="Python y Docker", needs=needs, shows=shows, missing=part)], CV, admits_students=students)[0]
        assert item["met"] == (not item["missing"])
        return item["missing"]

    levels = ["conocimiento", "experiencia", "estudios", "titulo", "otro"]
    accepted = {needs: [shows for shows in levels if not missing(needs, shows)] for needs in levels}
    assert accepted == {"conocimiento": levels, "experiencia": ["experiencia"], "estudios": ["titulo"], "titulo": ["titulo"], "otro": levels}
    assert not missing("titulo", "estudios", students=True) and not missing("estudios", "estudios", students=True)
    assert missing("titulo", "estudios") == "tener el título terminado"
    assert missing("experiencia", "conocimiento", "Docker") == "Docker"  # Lo concreto dice más que el nivel.


def test_what_is_missing_must_be_something_the_offer_asks_for():
    def missing(text, part, needs="conocimiento"):
        return proven([requirement("Python", text=text, missing=part, needs=needs, shows="conocimiento")], CV)[0]["missing"]

    assert missing("Conocimientos de Python", "experiencia práctica") == ""  # El nivel no lo decide esta frase.
    assert missing("Dominio de Python", "experiencia práctica", "experiencia") == "experiencia demostrada"
    assert missing("Python y Go", "Go") == "Go"
    assert missing("Montaje en rack", "servidores y racks") == "servidores y racks"
    assert missing("Ingeniero eléctrico", "rama eléctrica") == "rama eléctrica"
    assert missing("Python y C++", "C++") == "C++"
    c = proven([requirement("C", text="C y C++", missing="C++")], "Programo en C")[0]
    assert (c["met"], c["missing"]) == (False, "C++")


def test_unfinished_studies_count_the_same_whatever_gemini_says():
    year = datetime.now(timezone.utc).year
    studies = study_levels({"education": [
        {"degree": "Grado en Química", "year": "2022-Actualidad"}, {"degree": "Máster en Datos", "year": f"{year} - {year + 1}"},
        {"degree": "Bachillerato", "year": "2018 - 2020"}, {"degree": "FP de Cocina", "year": "Junio 2021"}, {"degree": "Curso", "year": ""},
    ]})
    assert studies == {"grado en química": "estudios", "máster en datos": "estudios", "bachillerato": "titulo", "fp de cocina": "titulo"}
    assert study_levels(None) == {}
    cv = "Grado en Química, Universidad de Vigo. Bachillerato"
    for needs in ("estudios", "titulo"):
        for shows in ("estudios", "titulo", "otro"):
            for part in ("", "Finalización del grado"):
                item = requirement("Grado en Química, Universidad de Vigo", text="Grado en Química", needs=needs, shows=shows, missing=part)
                assert proven([item], cv, studies)[0]["missing"] == "tener el título terminado"
                assert proven([item], cv, studies, admits_students=True)[0]["met"]
                assert proven([requirement("Bachillerato", text="Bachillerato", needs=needs, shows=shows)], cv, studies)[0]["met"]


def test_students_are_admitted_only_with_words_from_the_offer():
    def met(quote, description):
        gemini = FakeGemini(admits_students=quote, requirements=[requirement("Grado en Química", text="Grado", needs="estudios", shows="estudios")])
        job = make_job({})
        job.description = description
        out = analyze_job(gemini, "Grado en Química", job, SETTINGS)
        assert "admits_students" not in out
        return out["requirements"][0]["met"]

    assert met("cursando el último año", "Buscamos a alguien cursando el último año de carrera.")
    assert not met("cursando el último año", "Buscamos a alguien con el grado terminado.")
    assert not met("", "Buscamos a alguien con el grado terminado.")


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


def scored(*essentials, optional=(), affinity=80):
    items = [{"essential": True, "met": met} for met in essentials] + [{"essential": False, "met": met} for met in optional]
    return with_score({"match_score": affinity, "requirements": items})


def test_the_score_counts_the_essential_requirements():
    out = scored(True, False, False, False)
    assert (out["affinity"], out["match_score"]) == (80, 58)  # 0,6·80 + 0,4·25
    assert scored(True, True)["match_score"] == 88 and scored(False)["match_score"] == 48


def test_without_essentials_the_score_is_the_affinity():
    for out in (scored(), scored(optional=(False, False)), with_score({"match_score": 80})):
        assert (out["affinity"], out["match_score"]) == (80, 80)


def test_optional_requirements_do_not_count():
    assert scored(True, False, optional=(True, True, True))["match_score"] == scored(True, False)["match_score"] == 68


def test_scoring_twice_gives_the_same():
    once = scored(False, True, False)
    assert with_score(once) == once


def test_the_analysis_keeps_both_scores():
    gemini = FakeGemini(requirements=[requirement("Inglés B2"), requirement("", text="Docker")])
    out = analyze_job(gemini, CV, make_job({}), SETTINGS)
    assert (out["affinity"], out["match_score"]) == (80, 68)


def test_a_saved_analysis_is_rescored_without_gemini():
    saved = {"match_score": 90, "rules": ANALYSIS_RULES, "cover_letter": "Hola", "requirements": [{"essential": True, "met": False}]}
    gemini, job = FakeGemini(), make_job(saved)
    for _ in range(2):  # La segunda vez ya no cambia nada.
        worker = TenantWorker(None, "u1", analyzer=lambda j, s: analyze_job(gemini, "cv", j, s), rules=ANALYSIS_RULES)
        worker.repo = FakeRepo([job])
        worker.run(SETTINGS)
        assert gemini.calls == 0 and worker.repo.stats["cached"] == 1
        assert (job.analysis["affinity"], job.analysis["match_score"], job.analysis["cover_letter"]) == (90, 54, "Hola")
    assert worker.repo.saved == {}


def test_a_low_score_is_hidden_unless_you_already_moved_it():
    def shown(score, status="Nuevo"):
        job = make_job({"match_score": score})
        job.last_seen_at = datetime.now(timezone.utc).isoformat()
        job.status = status
        return TenantWorker._shown(job, SETTINGS)

    assert shown(LOW_SCORE) and not shown(LOW_SCORE - 1) and shown(LOW_SCORE - 1, "Aplicado")


def test_a_bare_name_does_not_ask_for_experience():
    met = lambda text: proven([requirement("Python", text=text, needs="experiencia", shows="conocimiento")], "Python")[0]["met"]
    assert met("Python")
    assert not met("Experiencia con Python")
