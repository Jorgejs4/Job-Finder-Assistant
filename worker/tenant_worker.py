"""Tenant-isolated scrape/analyse runner. It never touches legacy files."""

from __future__ import annotations

import hashlib
import json
import re
import time
from datetime import datetime, timezone
from io import BytesIO
from pathlib import PurePosixPath
from typing import Any, Callable, Iterable
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from utils.offer_rules import OFF_PROFILE_REASON, outside_experience, required_years
from utils.tenant_repository import Job, JobRun, TenantRepository
from utils.workflow_config import WorkflowConfig
from worker.availability import check_jobs, is_available, is_closed, portal as checked_portal
from worker.private_logs import run_private, workflow_inputs


MAX_FAILURES = 3  # Fallos seguidos de Gemini, que ya reintenta cada oferta, para dejar de insistir.
MIN_TEXT = 200  # Con menos letras no es el texto de una oferta.
MAX_TEXTS = 100  # Textos de LinkedIn que se leen por búsqueda; el resto entra en la siguiente.
TEXT_PAUSE = 5.0
MAX_BLOCKS = 3


def _identity(url: str) -> str:
    """LinkedIn da la misma oferta con varios enlaces: lo que no cambia es su número."""
    match = re.match(r"https?://(?:[\w-]+\.)?linkedin\.com/jobs/view/(?:.*-)?(\d+)/?(?:\?|$)", url)
    return f"linkedin:{match.group(1)}" if match else url


def _hash(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


# Gemini suele devolver los puestos en inglés aunque el CV esté en español.
# Los scrapers reciben el texto literalmente, así que sin estos alias una
# cuenta configurada en España terminaba buscando solo "Software Engineer".
_ROLE_ALIASES_ES = {
    "software engineer": "ingeniero de software",
    "software developer": "desarrollador de software",
    "application developer": "desarrollador de aplicaciones",
    "data analyst": "analista de datos",
    "systems engineer": "ingeniero de sistemas",
    "backend developer": "desarrollador backend",
    "frontend developer": "desarrollador frontend",
    "full stack developer": "desarrollador full stack",
    "data engineer": "ingeniero de datos",
    "data scientist": "científico de datos",
    "devops engineer": "ingeniero devops",
    "cloud engineer": "ingeniero cloud",
    "qa engineer": "ingeniero de calidad",
    "python developer": "desarrollador python",
    "java developer": "desarrollador java",
    "javascript developer": "desarrollador javascript",
}


def _expand_search_roles(roles: Iterable[str]) -> list[str]:
    """Return original roles plus Spanish aliases, without duplicates."""
    expanded: list[str] = []
    seen: set[str] = set()
    for role in roles:
        value = " ".join(str(role or "").split()).strip()
        if not value:
            continue
        for candidate in (value, _ROLE_ALIASES_ES.get(value.casefold())):
            if candidate and candidate.casefold() not in seen:
                seen.add(candidate.casefold())
                expanded.append(candidate)
    return expanded


def profile_text(content: dict[str, Any] | None, cv_text: str) -> str:
    """El CV confirmado en la web manda sobre el archivo subido."""
    return json.dumps(content, ensure_ascii=False, sort_keys=True) if content else cv_text


def search_profile(gemini: Any, text: str, content: dict[str, Any] | None, preferred: list[str] | None = None) -> tuple[list[str], str]:
    """Puestos que buscar y descripción de la profesión. Si Gemini falla, usa los puestos del CV."""
    try:
        profile = gemini.analyze_cv(text)
        roles, summary, skills = list(profile.recommended_roles), profile.summary, list(profile.key_skills)
    except Exception as exc:
        print(f"[Perfil] No se pudo analizar el CV: {type(exc).__name__}")
        content = content or {}
        roles = [str(item.get("role") or "") for item in content.get("experience") or []]
        summary, skills = str(content.get("summary") or ""), []
    roles = [role for role in (preferred or roles) if role.strip()][:4]
    return roles, f"Puestos: {', '.join(roles)}\nHabilidades: {', '.join(skills[:20])}\n{summary}".strip()


def job_years(job: Job) -> int | None:
    """Lo que dedujo la IA y, si no hay análisis, lo que dice el texto."""
    years = (job.analysis or {}).get("required_experience")
    return years if isinstance(years, int) else (job.raw_data or {}).get("required_years")


def analyze_job(gemini: Any, cv_text: str, job: Job, settings: WorkflowConfig) -> dict[str, Any]:
    """Puntúa la oferta y añade salario y consejos. El CV y la carta se crean bajo demanda en la web."""
    description = job.description or job.title
    match = gemini.match_offer(cv_text, job.title, description, settings.years_of_experience)
    analysis = {**match.model_dump(), "details_pending": False}
    try:
        details = gemini.match_details(cv_text, job.title, description, match).model_dump()
        if (details.get("required_experience") or 0) < 0:
            details["required_experience"] = None
        analysis.update(details)
    except Exception as exc:
        print(f"[Detalles] Se reintentará en la próxima ejecución: {type(exc).__name__}")
        analysis["details_pending"] = True
    return analysis


class TenantWorker:
    def __init__(
        self,
        client: Any,
        user_id: str,
        *,
        scrapers: Iterable[Any] = (),
        analyzer: Callable[..., Any] | None = None,
        cv_loader: Callable[[str], str] | None = None,
        off_profile: Callable[[list[str]], set[int]] | None = None,
        profile_key: str | None = None,
        checker: Callable[[Iterable[Job]], dict[str, str]] | None = None,
        read_offer: Callable[[str], tuple[str, str]] | None = None,
        sleep: Callable[[float], None] = time.sleep,
    ):
        self.repo = TenantRepository(client, user_id)
        self.scrapers = list(scrapers)
        self.analyzer = analyzer
        self.cv_loader = cv_loader
        self.cv_text = ""
        self.off_profile = off_profile
        self.profile_key = profile_key
        self.checker = checker
        self.read_offer = read_offer
        self.sleep = sleep

    def _judge(self, jobs: list[Job], *, batch: int = 100) -> dict[int, bool]:
        """{posición: es de otro sector}. Lo que Gemini no pudo revisar no aparece."""
        verdicts: dict[int, bool] = {}
        if not self.off_profile or not self.profile_key:
            return verdicts
        for start in range(0, len(jobs), batch):
            group = jobs[start:start + batch]
            try:
                off = self.off_profile([job.title for job in group])
            except Exception as exc:
                print(f"[Perfil] Grupo sin revisar: {type(exc).__name__}")
                continue
            verdicts.update({start + index: index in off for index in range(len(group))})
        return verdicts

    def _drop_off_profile(self, jobs: list[Job]) -> list[Job]:
        """Quita antes de guardar las ofertas nuevas de otro sector."""
        unique = list({job.canonical_url: job for job in jobs}.values())
        if not self.off_profile or not self.profile_key:
            return unique
        known = {job.canonical_url for job in self.repo.list_jobs()}
        fresh = [job for job in unique if job.canonical_url not in known]
        verdicts = self._judge(fresh)
        dropped = {fresh[index].canonical_url for index, off in verdicts.items() if off}
        for index, off in verdicts.items():
            if not off:
                fresh[index].profile_key = self.profile_key
        return [job for job in unique if job.canonical_url not in dropped]

    def _match_saved(self, jobs: list[Job]) -> dict[str, Job]:
        """Da a cada oferta ya guardada el enlace con el que se guardó, para no repetirla."""
        saved = {job.canonical_url: job for job in self.repo.list_jobs()}
        links = {_identity(url): url for url in saved}
        for job in jobs:
            job.canonical_url = links.get(_identity(job.canonical_url), job.canonical_url)
        return saved

    def _add_texts(self, jobs: list[Job], saved: dict[str, Job]) -> list[Job]:
        """Pone el texto a las ofertas que llegan sin él. Las nuevas que sigan sin texto esperan a otra búsqueda."""
        ready: list[Job] = []
        read = failed = 0
        for job in jobs:
            if job.description or not self.read_offer or not _identity(job.canonical_url).startswith("linkedin:"):
                ready.append(job)
                continue
            old = saved.get(job.canonical_url)
            text = (old.description or "") if old else ""
            if len(text) < MIN_TEXT and not (old and old.archived) and read < MAX_TEXTS and failed < MAX_BLOCKS:
                if read:
                    self.sleep(TEXT_PAUSE)
                read += 1
                fresh, state = self.read_offer(job.canonical_url)
                if state == "closed":
                    failed = 0
                    if old:
                        self.repo.update_jobs([old.id], self._closed())
                    continue
                if state == "open":
                    job.last_seen_at = datetime.now(timezone.utc).isoformat()
                failed = 0 if fresh else failed + 1
                text = fresh or text
            if text or old:
                job.description = text or None
                ready.append(job)
        print(f"[Textos] {read} leídos y {len(jobs) - len(ready)} ofertas aplazadas")
        return ready

    @staticmethod
    def _closed() -> dict[str, Any]:
        return {"sync_status": "closed", "invalidated_at": datetime.now(timezone.utc).isoformat(), "invalid_reason": "Ya no admite solicitudes"}

    def _refresh_saved(self) -> None:
        """Comprueba qué sigue abierto y archiva lo guardado que es de otro sector."""
        if not self.checker and not self.off_profile:
            return
        jobs = [job for job in self.repo.list_jobs() if job.id]
        now = datetime.now(timezone.utc).isoformat()
        states = self.checker(jobs) if self.checker else {}
        opened = [job_id for job_id, state in states.items() if state == "open"]
        closed = [job_id for job_id, state in states.items() if state == "closed"]
        self.repo.update_jobs(opened, {"sync_status": "active", "last_seen_at": now, "invalidated_at": None, "invalid_reason": None})
        self.repo.update_jobs(closed, self._closed())
        for job in jobs:
            if states.get(job.id) == "open":
                job.last_seen_at, job.sync_status = now, "active"
            elif states.get(job.id) == "closed":
                job.sync_status = "closed"
        print(f"[Disponibilidad] {len(opened)} abiertas y {len(closed)} cerradas")

        visible = [job for job in jobs if is_available(job)]
        for job in visible:
            years = required_years(job.title, job.description) if job_years(job) is None else None
            if years is not None:
                self.repo.update_job(job.id, {"raw_data": {**job.raw_data, "required_years": years}})

        # Lo que archivó el usuario o tiene una candidatura en marcha no se toca.
        pending = [
            job for job in visible
            if job.profile_key != self.profile_key and job.status == "Nuevo"
            and (not job.archived or job.archive_reason == OFF_PROFILE_REASON)
        ]
        verdicts = self._judge(pending)
        off = [pending[index].id for index, value in verdicts.items() if value]
        back = [pending[index].id for index, value in verdicts.items() if not value and pending[index].archived]
        fine = [pending[index].id for index, value in verdicts.items() if not value and not pending[index].archived]
        self.repo.update_jobs(off, {"archived": True, "archive_reason": OFF_PROFILE_REASON, "profile_key": self.profile_key})
        self.repo.update_jobs(back, {"archived": False, "archive_reason": None, "profile_key": self.profile_key})
        self.repo.update_jobs(fine, {"profile_key": self.profile_key})
        print(f"[Perfil] {len(off)} archivadas por ser de otro sector y {len(back)} recuperadas")

    def run(self, config: WorkflowConfig | dict[str, Any] | None = None, *, reanalyze: bool | None = None) -> dict[str, int]:
        settings = WorkflowConfig.from_mapping(config)
        do_reanalyze = settings.reanalyze if reanalyze is None else reanalyze
        profile = self.repo.get_profile()
        if profile and profile.cv_path and self.cv_loader:
            self.cv_text = self.cv_loader(profile.cv_path)
        run = self.repo.create_run(JobRun(run_key=_hash({"config": settings.model_dump(), "reanalyze": do_reanalyze})))
        collected: list[dict[str, Any]] = []
        completed_sources: set[str] = set()
        errors: list[str] = []
        if not do_reanalyze:
            portals: dict[str, str] = {}  # Portal sin ofertas todavía -> motivo.
            productive: set[str] = set()
            blocked: dict[str, str] = {}  # Portal que dejó de responder a mitad -> motivo.
            for scraper in self.scrapers:
                failure = ""
                try:
                    results = scraper.scrape_jobs("", settings.locations) or []
                    collected.extend(results[: settings.max_jobs_per_scraper])
                    for item in results:
                        source = str(item.get("source", "")).split("/", 1)[0]
                        if source and not getattr(scraper, "blocked", None):  # A medias no se sabe qué falta.
                            completed_sources.add(source)
                        productive.add(str(item.get("source", "")))
                except Exception as exc:
                    print(f"[Scraper] Error aislado: {exc}")
                    failure = str(exc)[:200]
                blocked.update(getattr(scraper, "blocked", {}))
                for portal in getattr(scraper, "portals", []):
                    portals[portal] = failure or getattr(scraper, "problem", "") or portals.get(portal, "")
            for portal, problem in portals.items():
                reason = blocked.get(portal) or problem
                if portal not in productive:
                    errors.append(f"{portal}: 0 ofertas" + (f" ({reason})" if reason else ""))
                elif portal in blocked:
                    errors.append(f"{portal}: búsqueda incompleta ({reason})")
            jobs = [self._normalize(item) for item in collected if item.get("link") or item.get("canonical_url")]
            stored = self._match_saved(jobs)
            observed_urls = {job.canonical_url for job in jobs}
            saved = self.repo.sync_jobs(run.id, self._add_texts(self._drop_off_profile(jobs), stored))
            self.repo.mark_missing(observed_urls, completed_sources)
            self._refresh_saved()
            if self.checker or self.off_profile:
                current = {job.id: job for job in self.repo.list_jobs()}
                saved = [current.get(job.id, job) for job in saved]
        else:
            self._refresh_saved()
            saved = self.repo.list_jobs(include_archived=False)
            if self.checker:
                saved = [job for job in saved if is_available(job)]

        analyzed = 0
        cached = 0
        failures = waiting = 0  # Fallos seguidos de Gemini y ofertas que se quedan esperando.
        limit = settings.reanalysis_limit if do_reanalyze else settings.max_gemini_jobs
        try:
            for job in saved:
                if is_closed(job) or (self.checker and not is_available(job)) or (job.archived and job.archive_reason == OFF_PROFILE_REASON):
                    continue
                if outside_experience(job_years(job), settings.min_offer_experience, settings.max_offer_experience):
                    continue
                content_hash = _hash({"title": job.title, "company": job.company, "description": job.description, "url": job.canonical_url})
                analysis_hash = settings.analysis_hash()
                pending = bool((job.analysis or {}).get("details_pending"))
                if not pending and not settings.force_missing_documents and job.content_hash == content_hash and job.analysis_hash == analysis_hash and job.analysis:
                    cached += 1
                    continue
                hit = self.repo.find_cached_analysis(content_hash, analysis_hash)
                if hit and hit.analysis and not hit.analysis.get("details_pending"):
                    self.repo.save_analysis_cache(job.id, content_hash, analysis_hash, {**(job.analysis or {}), **hit.analysis})
                    cached += 1
                    continue
                if not self.analyzer:
                    continue
                if failures >= MAX_FAILURES:
                    waiting += 1
                    continue
                try:
                    result = self.analyzer(job, settings)
                    fresh = result.model_dump() if hasattr(result, "model_dump") else dict(result)
                    # Conserva lo que generaron versiones anteriores, como cartas ya escritas.
                    analysis = {**(job.analysis or {}), **fresh}
                    self.repo.save_analysis_cache(job.id, content_hash, analysis_hash, analysis)
                    analyzed += 1
                    failures = failures + 1 if fresh.get("details_pending") else 0
                except Exception as exc:
                    failures += 1
                    errors.append(f"{job.canonical_url}: {exc}")
                if limit and analyzed >= limit:
                    break
            if waiting:
                errors.append(f"Gemini ha dejado de responder: {waiting} ofertas esperan a la próxima búsqueda")
            self.repo.finish_run(
                run.id, status="completed",
                stats={"found": len(saved), "analyzed": analyzed, "cached": cached},
                errors=errors,
            )
        except Exception as exc:
            self.repo.finish_run(
                run.id, status="failed",
                stats={"found": len(saved), "analyzed": analyzed, "cached": cached},
                errors=errors + [str(exc)],
            )
            raise
        return {"found": len(saved), "analyzed": analyzed, "cached": cached, "errors": len(errors)}

    @staticmethod
    def _normalize(item: dict[str, Any]) -> Job:
        data = dict(item)
        data["canonical_url"] = TenantWorker._canonical_url(
            data.pop("canonical_url", data.pop("link", ""))
        )
        data.setdefault("source_job_id", data["canonical_url"])
        data.setdefault("raw_data", dict(item))
        years = required_years(str(data.get("title") or ""), data.get("description"))
        if years is not None:
            data["raw_data"] = {**data["raw_data"], "required_years": years}
        # Donde se puede abrir la oferta, salir en el buscador no demuestra que siga abierta.
        data["last_seen_at"] = None if checked_portal(data["canonical_url"]) else datetime.now(timezone.utc).isoformat()
        return Job.model_validate(data)

    @staticmethod
    def _canonical_url(value: str) -> str:
        parsed = urlsplit(str(value or "").strip())
        if not parsed.scheme or not parsed.netloc:
            return str(value or "").strip().rstrip("/")
        query = [
            (key, val) for key, val in parse_qsl(parsed.query)
            if not key.lower().startswith(("utm_", "ref", "src"))
        ]
        return urlunsplit((
            parsed.scheme.lower(), (parsed.hostname or "").lower(), parsed.path.rstrip("/"),
            urlencode(query), "",
        ))


def main() -> dict[str, int]:
    """CLI entry point used by Actions; all credentials come from environment secrets."""
    from scrapers.jobspy_scraper import JobSpyScraper
    from utils.gemini_client import GeminiClient
    from utils.cv_storage import CVStorage
    from utils.supabase_client import create_server_client

    user_id, raw_config = workflow_inputs()
    settings = WorkflowConfig.model_validate(raw_config)
    if not user_id:
        raise SystemExit("Falta el usuario de la búsqueda.")
    gemini = GeminiClient()

    client = create_server_client()

    def load_cv(path: str) -> str:
        data = CVStorage(client).download_cv(user_id, path)
        suffix = PurePosixPath(path).suffix.lower()
        if suffix == ".pdf":
            from pypdf import PdfReader
            return "\n".join(page.extract_text() or "" for page in PdfReader(BytesIO(data)).pages)
        if suffix == ".docx":
            import docx
            return "\n".join(paragraph.text for paragraph in docx.Document(BytesIO(data)).paragraphs)
        return data.decode("utf-8")

    from scrapers.infojobs_scraper import InfoJobsScraper
    from scrapers.linkedin_scraper import LinkedInScraper
    from scrapers.remotive_scraper import RemotiveScraper
    from scrapers.tecnobs_scraper import TecnoJobsScraper
    from scrapers.jooble_scraper import JoobleScraper
    from scrapers.getonbrd_scraper import GetOnBoardScraper
    from scrapers.jobfluent_scraper import JobfluentScraper

    repository = TenantRepository(client, user_id)
    worker_profile = repository.get_profile()
    # Las primeras versiones guardaban el path dentro de preferences; las
    # actuales lo guardan en cv_path. Mantener ambos formatos permite que un
    # CV visible en el dashboard siga siendo utilizable por Actions después
    # de la migración multiusuario.
    profile_cv_path = worker_profile.cv_path if worker_profile else None
    if not profile_cv_path and worker_profile:
        profile_cv_path = (worker_profile.preferences or {}).get("cv_path")
    if not worker_profile:
        raise SystemExit("El usuario indicado no tiene perfil en Supabase.")
    if not profile_cv_path:
        raise SystemExit(
            "El perfil existe pero no tiene cv_path. Comprueba que GitHub Actions "
            "usa el mismo SUPABASE_URL que la web y que el CV se guardó en la cuenta actual."
        )
    print(f"[CV] Perfil encontrado; descargando CV configurado ({PurePosixPath(str(profile_cv_path)).suffix.lower()})")
    cv_text = load_cv(str(profile_cv_path))
    if not cv_text.strip():
        raise SystemExit("El CV se descargó, pero no contiene texto extraíble.")

    confirmed = repository.get_confirmed_cv()
    text = profile_text(confirmed, cv_text)
    roles, profession = search_profile(gemini, text, confirmed, worker_profile.preferences.get("roles"))
    roles = _expand_search_roles(roles)
    if not roles:
        raise SystemExit("No se pudo saber qué puestos buscar a partir del CV.")
    print(f"[Perfil] Consultas de puestos ({len(roles)}): {', '.join(roles)}")

    scraper_classes = [
        InfoJobsScraper, LinkedInScraper, RemotiveScraper,
        TecnoJobsScraper, GetOnBoardScraper,
    ]
    if JoobleScraper.available():
        scraper_classes.append(JoobleScraper)
    if settings.use_jobspy:
        scraper_classes.append(lambda: JobSpyScraper(
            sites=settings.jobspy_sites,
            max_jobs=settings.max_jobs_per_scraper,
        ))
    if settings.headless:
        scraper_classes.append(JobfluentScraper)
    scrapers = [factory() for factory in scraper_classes]

    class RoleScraper:
        def __init__(self, scraper, role):
            self.scraper, self.role = scraper, role
            self.portals = scraper.portals

        @property
        def problem(self):
            return self.scraper.problem

        @property
        def blocked(self):
            return self.scraper.blocked

        def scrape_jobs(self, _query, locations):
            return self.scraper.scrape_jobs(self.role, locations)

    role_scrapers = [RoleScraper(scraper, role) for role in roles for scraper in scrapers]
    worker = TenantWorker(
        client,
        user_id,
        scrapers=role_scrapers,
        analyzer=lambda job, config: analyze_job(gemini, cv_text, job, config),
        cv_loader=load_cv,
        off_profile=lambda titles: gemini.off_profile_titles(profession, titles),
        profile_key=_hash(text),
        checker=check_jobs,
        read_offer=next(scraper.read_offer for scraper in scrapers if isinstance(scraper, LinkedInScraper)),
    )
    return worker.run(settings)


if __name__ == "__main__":
    raise SystemExit(run_private(main))
