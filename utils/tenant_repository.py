"""Typed, tenant-scoped persistence operations for Supabase."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
import time
from typing import Any, Iterable, TypeVar

import httpx
from pydantic import BaseModel, ConfigDict, Field


class TenantRepositoryError(RuntimeError):
    """Raised when a tenant-scoped Supabase operation fails."""


class TenantOwnershipError(TenantRepositoryError):
    """Raised when an object does not belong to the current tenant."""


class _Record(BaseModel):
    model_config = ConfigDict(extra="allow")
    id: str | None = None
    user_id: str | None = None


class UserProfile(_Record):
    email: str = ""
    full_name: str = ""
    avatar_url: str = ""
    google_subject: str | None = None
    cv_path: str | None = None
    cv_hash: str | None = None
    preferences: dict[str, Any] = Field(default_factory=dict)


WEB_KEYS = ("interview_prep", "form_answers", "company_research")  # Partes del análisis que escribe la web, no la búsqueda.


class Job(_Record):
    canonical_url: str = ""
    source: str = ""
    source_job_id: str | None = None
    title: str = ""
    company: str = ""
    location: str | None = None
    description: str | None = None
    date_posted: str | None = None
    status: str = "Nuevo"
    archived: bool = False
    archive_reason: str | None = None
    content_hash: str | None = None
    analysis_hash: str | None = None
    analysis: dict[str, Any] | None = None
    raw_data: dict[str, Any] = Field(default_factory=dict)
    missing_streak: int = 0
    sync_status: str = "active"
    invalidated_at: str | None = None
    invalid_reason: str | None = None
    last_seen_at: str | None = None
    profile_key: str | None = None


class JobRun(_Record):
    run_key: str = ""
    status: str = "running"
    started_at: str | None = None
    finished_at: str | None = None
    stats: dict[str, Any] = Field(default_factory=dict)
    errors: list[Any] = Field(default_factory=list)


class Feedback(_Record):
    job_id: str | None = None
    feedback: str
    status: str = "pending"
    completed_at: str | None = None


class NotionConnection(_Record):
    workspace_id: str | None = None
    workspace_name: str | None = None
    database_id: str
    access_token: str | None = None


T = TypeVar("T", bound=BaseModel)
RUN_LIMIT = timedelta(hours=2, minutes=10)  # Actions corta a las dos horas: pasado esto, una búsqueda abierta es que murió.


class TenantRepository:
    """Repository whose every read/update/delete is constrained to one user."""

    def __init__(self, client: Any, user_id: str):
        self.client = client
        self.user_id = str(user_id or "").strip()
        if not self.user_id:
            raise TenantRepositoryError("Se requiere un user_id autenticado para acceder al repositorio.")

    def _query(self, table: str):
        # Keep this constraint at the repository boundary, even with a service-role client.
        return self.client.table(table).select("*").eq("user_id", self.user_id)

    def _profile_query(self):
        # user_profiles uses the auth user UUID as its primary key, named `id`.
        return self.client.table("user_profiles").select("*").eq("id", self.user_id)

    @staticmethod
    def _data(response: Any) -> list[dict[str, Any]]:
        data = getattr(response, "data", response)
        if data is None:
            return []
        if isinstance(data, dict):
            return [data]
        return list(data)

    def _execute(self, query: Any, operation: str) -> list[dict[str, Any]]:
        for attempt in range(3):
            try:
                return self._data(query.execute())
            except Exception as exc:
                # PostgREST can briefly reject a valid service-role JWT when
                # the runner clock is a few seconds behind Supabase. Retry
                # the same request before failing the whole tenant run.
                code = str(getattr(exc, "code", "") or "")
                detail = str(exc)
                # Un corte de red o un 5xx de la pasarela tampoco debe tirar una búsqueda de media hora.
                passing = isinstance(exc, httpx.TransportError) or code in ("502", "503", "504")
                if passing or code == "PGRST303" or "JWT issued at future" in detail:
                    if attempt < 2:
                        time.sleep(3 * (attempt + 1))
                        continue
                raise TenantRepositoryError(f"Error Supabase en {operation}: {exc}") from exc
        raise TenantRepositoryError(f"Error Supabase en {operation}: no se pudo completar la petición")

    def _execute_paged(self, query: Any, operation: str, page_size: int = 500) -> list[dict[str, Any]]:
        """Read all rows despite Supabase/PostgREST's default 1000-row limit."""
        rows: list[dict[str, Any]] = []
        start = 0
        if hasattr(query, "order"):  # Sin orden fijo, entre página y página se repiten filas y se pierden otras.
            query = query.order("id")
        while True:
            # Lightweight test doubles and compatible clients may not expose
            # PostgREST's range() helper; their execute() result is already
            # bounded, so use it directly.
            page_query = query.range(start, start + page_size - 1) if hasattr(query, "range") else query
            page = self._execute(page_query, operation)
            rows.extend(page)
            if not hasattr(query, "range"):
                return rows
            if len(page) < page_size:
                return rows
            start += page_size

    def _owned_payload(self, model: BaseModel) -> dict[str, Any]:
        payload = model.model_dump(exclude_none=True)
        payload.pop("user_id", None)
        payload["user_id"] = self.user_id
        return payload

    @staticmethod
    def _one(rows: list[dict[str, Any]], model: type[T]) -> T | None:
        return model.model_validate(rows[0]) if rows else None

    def get_profile(self) -> UserProfile | None:
        return self._one(self._execute(self._profile_query(), "leer perfil"), UserProfile)

    def get_profile_by_google_subject(self, subject: str) -> UserProfile | None:
        rows = self._execute(
            self.client.table("user_profiles").select("*").eq("google_subject", subject).limit(1),
            "buscar perfil OIDC",
        )
        return self._one(rows, UserProfile)

    def upsert_profile(self, profile: UserProfile | dict[str, Any]) -> UserProfile:
        model = profile if isinstance(profile, UserProfile) else UserProfile.model_validate(profile)
        payload = model.model_dump(exclude_none=True)
        # user_profiles is keyed by id, unlike tenant-owned child tables.
        payload.pop("user_id", None)
        payload["id"] = self.user_id
        rows = self._execute(self.client.table("user_profiles").upsert(payload, on_conflict="id"), "guardar perfil")
        return self._one(rows, UserProfile) or UserProfile.model_validate(payload)

    def upsert_schedule(self, config: dict[str, Any], next_run_at: str, enabled: bool = True) -> dict[str, Any]:
        payload = {
            "user_id": self.user_id,
            "config": dict(config),
            "next_run_at": next_run_at,
            "enabled": bool(enabled),
        }
        rows = self._execute(
            self.client.table("workflow_schedules").upsert(payload, on_conflict="user_id"),
            "guardar programación",
        )
        return rows[0] if rows else payload

    def list_jobs(self, *, status: str | None = None, include_archived: bool = True) -> list[Job]:
        query = self._query("jobs")
        if status:
            query = query.eq("status", status)
        if not include_archived:
            query = query.eq("archived", False)
        return [Job.model_validate(row) for row in self._execute_paged(query, "listar jobs")]

    def get_job(self, job_id: str) -> Job | None:
        rows = self._execute(self._query("jobs").eq("id", str(job_id)), "leer job")
        return self._one(rows, Job)

    def upsert_job(self, job: Job | dict[str, Any], known: dict[str, Job] | None = None) -> Job:
        """Con `known` (enlace -> oferta guardada) no hace falta preguntar si ya existía."""
        model = job if isinstance(job, Job) else Job.model_validate(job)
        payload = self._owned_payload(model)
        # Scrapers can enrich a listing with source-specific fields
        # (salary_raw, salary_min, is_remote, experience_hint, etc.). Keep
        # those fields in raw_data instead of sending arbitrary JSON keys to
        # PostgREST: a new scraper field must never break the whole workflow
        # because the SQL schema has not been altered yet.
        job_columns = {
            "user_id", "canonical_url", "source", "source_job_id", "title",
            "company", "location", "description", "date_posted", "status",
            "archived", "archive_reason", "content_hash", "analysis_hash",
            "analysis", "raw_data", "missing_streak", "sync_status",
            "invalidated_at", "invalid_reason", "last_seen_at", "profile_key",
            "salary_min", "salary_max", "is_remote",
        }
        raw_data = dict(payload.get("raw_data") or {})
        for key in list(payload):
            if key not in job_columns:
                raw_data.setdefault(key, payload.pop(key))
        payload["raw_data"] = raw_data
        # The natural key owns the upsert. Never let an incoming primary key
        # target a row that belongs to another tenant.
        payload.pop("id", None)
        if known is None:
            existing = self._execute(
                self._query("jobs").eq("canonical_url", model.canonical_url).limit(1),
                "buscar job existente",
            )
        else:
            existing = [known[model.canonical_url].model_dump()] if model.canonical_url in known else []
        if existing:
            # Scraper observations must not reset user-owned state or a prior
            # analysis. Those fields are changed only by explicit operations.
            # Tampoco cambia su identificador: con otro enlace, podría ser el de otra oferta guardada.
            for key in ("status", "archived", "archive_reason", "analysis", "analysis_hash", "source", "source_job_id"):
                payload.pop(key, None)
            if existing[0].get("sync_status") == "invalidated_by_user":
                payload.pop("sync_status", None)
            elif existing[0].get("sync_status") == "closed" and "last_seen_at" not in payload:
                payload["last_seen_at"] = None  # Vuelve a salir en el buscador: hay que comprobarla otra vez.
            rows = self._execute(
                self.client.table("jobs").update(payload)
                .eq("user_id", self.user_id)
                .eq("id", existing[0]["id"]),
                "actualizar observación de job",
            )
            return self._one(rows, Job) or Job.model_validate({**existing[0], **payload})
        rows = self._execute(
            self.client.table("jobs").upsert(payload, on_conflict="user_id,canonical_url"),
            "guardar job",
        )
        return self._one(rows, Job) or Job.model_validate(payload)

    def get_confirmed_cv(self) -> dict[str, Any] | None:
        """Contenido del CV que el usuario confirmó en «Mi CV»."""
        rows = self._execute(self._query("base_cvs").eq("status", "confirmed").limit(1), "leer CV confirmado")
        return (rows[0].get("content") or None) if rows else None

    def update_jobs(self, job_ids: list[str], updates: dict[str, Any], *, chunk: int = 100, only_new: bool = False) -> None:
        """El mismo cambio para muchas ofertas."""
        if "user_id" in updates:
            raise TenantOwnershipError("user_id no se puede modificar desde el repositorio.")
        for start in range(0, len(job_ids), chunk):
            query = self.client.table("jobs").update(updates).eq("user_id", self.user_id).in_("id", job_ids[start:start + chunk])
            self._execute(query.eq("status", "Nuevo") if only_new else query, "actualizar jobs")

    def mark_missing(self, observed_urls: set[str], completed_sources: set[str], jobs: Iterable[Job] | None = None) -> int:
        """Record absence only for sources whose complete query succeeded."""
        if not completed_sources:
            return 0
        gone: list[Job] = []
        for job in self.list_jobs(include_archived=True) if jobs is None else jobs:
            source_family = job.source.split("/", 1)[0]
            if source_family not in completed_sources or job.canonical_url in observed_urls:
                continue
            # Las que ya faltaban no cambian: reescribirlas eran miles de filas en cada búsqueda.
            if job.sync_status not in ("invalidated_by_user", "closed", "missing"):
                gone.append(job)
        self.update_jobs([job.id for job in gone], {"missing_streak": 1, "sync_status": "missing"})
        for job in gone:
            job.missing_streak, job.sync_status = 1, "missing"
        return len(gone)

    def update_job(self, job_id: str, updates: dict[str, Any]) -> Job:
        if "user_id" in updates:
            raise TenantOwnershipError("user_id no se puede modificar desde el repositorio.")
        payload = dict(updates)
        payload.pop("id", None)
        query = (
            self.client.table("jobs")
            .update(payload)
            .eq("user_id", self.user_id)
            .eq("id", str(job_id))
        )
        rows = self._execute(
            query,
            "actualizar job",
        )
        return self._one(rows, Job) or self.get_job(str(job_id)) or self._missing("job", job_id)

    def _missing(self, kind: str, object_id: Any):
        raise TenantOwnershipError(f"{kind} {object_id} no existe o no pertenece al usuario actual.")

    def save_analysis_cache(
        self, job_id: str, content_hash: str, analysis_hash: str, analysis: dict[str, Any]
    ) -> Job:
        # Lo que creaste en la web mientras se analizaba no está en la copia que cargó la búsqueda.
        current = self.get_job(str(job_id))
        made = {key: value for key, value in ((current and current.analysis) or {}).items() if key in WEB_KEYS and value}
        analysis = {**analysis, **made}
        return self.update_job(
            job_id,
            {"content_hash": content_hash, "analysis_hash": analysis_hash, "analysis": analysis},
        )

    def create_run(self, run: JobRun | dict[str, Any]) -> JobRun:
        model = run if isinstance(run, JobRun) else JobRun.model_validate(run)
        payload = self._owned_payload(model)
        payload.pop("id", None)
        payload.setdefault("started_at", datetime.now(timezone.utc).isoformat())
        rows = self._execute(
            self.client.table("job_runs").upsert(payload, on_conflict="user_id,run_key"),
            "crear ejecución",
        )
        return self._one(rows, JobRun) or JobRun.model_validate(payload)

    def close_dead_runs(self) -> None:
        """Una búsqueda que Actions cortó no pudo despedirse: seguiría «en marcha» para siempre."""
        limit = datetime.now(timezone.utc) - RUN_LIMIT
        reasons = {"running": "Se cortó antes de terminar", "queued": "No llegó a arrancar"}
        for run in self.list_runs():
            if run.status in reasons and run.started_at and datetime.fromisoformat(run.started_at.replace("Z", "+00:00")) < limit:
                self.finish_run(run.id, status="failed", errors=[*run.errors, reasons[run.status]])

    def start_run(self, run_key: str) -> JobRun | None:
        """Abre la búsqueda, usando la fila que dejó en cola la web si la hay. None si ya hay otra en marcha."""
        self.close_dead_runs()
        runs = self.list_runs()
        if any(run.status == "running" for run in runs):
            return None
        queued = self._queued(runs)
        if not queued:
            return self.create_run(JobRun(run_key=run_key))
        self.update_run(queued.id, {"status": "running", "started_at": datetime.now(timezone.utc).isoformat()})
        return queued.model_copy(update={"status": "running"})

    @staticmethod
    def _queued(runs: list[JobRun]) -> JobRun | None:
        return max((run for run in runs if run.status == "queued"), key=lambda run: run.started_at or "", default=None)

    def fail_queued(self, reason: str) -> None:
        """La búsqueda no ha podido ni empezar: que en la web no se quede esperando."""
        queued = self._queued(self.list_runs())
        if queued:
            self.finish_run(queued.id, status="failed", errors=[reason])

    def update_run(self, run_id: str, updates: dict[str, Any]) -> None:
        self._execute(self.client.table("job_runs").update(updates).eq("user_id", self.user_id).eq("id", str(run_id)), "actualizar ejecución")

    def last_profile(self, key: str) -> dict[str, Any] | None:
        """Puestos y sector que se sacaron de este mismo CV en la última búsqueda que los guardó."""
        runs = [run for run in self.list_runs() if (run.stats.get("profile") or {}).get("key") == key]
        return max(runs, key=lambda run: run.started_at or "").stats["profile"] if runs else None

    def list_runs(self) -> list[JobRun]:
        return [JobRun.model_validate(row) for row in self._execute_paged(self._query("job_runs"), "listar ejecuciones")]

    def known_companies(self) -> list[tuple[str, str]]:
        """Empresa y fuente de cada oferta guardada: de ahí salen las webs de empleo que mirar."""
        rows = self._execute_paged(self._query("jobs").select("company,source"), "listar empresas")
        return [(str(row.get("company") or ""), str(row.get("source") or "")) for row in rows]

    def last_searches(self) -> dict[str, str]:
        """Cuándo se completó por última vez cada consulta, según las búsquedas anteriores."""
        last: dict[str, str] = {}
        for run in self.list_runs():
            for key, moment in (run.stats.get("searched") or {}).items():
                last[key] = max(last.get(key, ""), moment)
        return last

    def get_run(self, run_id: str) -> JobRun | None:
        rows = self._execute(self._query("job_runs").eq("id", str(run_id)), "leer ejecución")
        return self._one(rows, JobRun)

    def list_run_job_ids(self, run_id: str) -> list[str]:
        rows = self._execute(
            self._query("run_jobs").select("job_id").eq("run_id", str(run_id)),
            "listar ofertas de ejecución",
        )
        return [str(row.get("job_id")) for row in rows if row.get("job_id")]

    def finish_run(self, run_id: str, *, status: str, stats: dict[str, Any] | None = None, errors: list[Any] | None = None) -> JobRun:
        payload: dict[str, Any] = {
            "status": status,
            "finished_at": datetime.now(timezone.utc).isoformat(),
        }
        if stats is not None:
            payload["stats"] = stats
        if errors is not None:
            payload["errors"] = errors
        rows = self._execute(
            self.client.table("job_runs").update(payload)
            .eq("user_id", self.user_id)
            .eq("id", str(run_id)),
            "finalizar ejecución",
        )
        return self._one(rows, JobRun) or self.get_run(run_id) or self._missing("ejecución", run_id)

    def attach_jobs_to_run(self, run_id: str, job_ids: list[str]) -> int:
        if not self.get_run(run_id):
            raise TenantOwnershipError(f"La ejecución {run_id} no pertenece al usuario actual.")
        # La clave (user_id, job_id) de la tabla rechaza las ofertas de otro usuario.
        rows = [{"user_id": self.user_id, "run_id": str(run_id), "job_id": job_id} for job_id in dict.fromkeys(map(str, job_ids))]
        if not rows:
            return 0
        self._execute(self.client.table("run_jobs").upsert(rows, on_conflict="user_id,run_id,job_id"), "vincular jobs")
        return len(rows)

    def sync_jobs(self, run_id: str, jobs: list[Job | dict[str, Any]], known: dict[str, Job] | None = None) -> list[Job]:
        if not self.get_run(run_id):
            raise TenantOwnershipError(f"La ejecución {run_id} no pertenece al usuario actual.")
        saved = [self.upsert_job(job, known) for job in jobs]
        self.attach_jobs_to_run(run_id, [job.id for job in saved if job.id])
        return saved

    def create_feedback(self, feedback: Feedback | dict[str, Any]) -> Feedback:
        model = feedback if isinstance(feedback, Feedback) else Feedback.model_validate(feedback)
        if model.job_id and not self.get_job(model.job_id):
            raise TenantOwnershipError(f"El job {model.job_id} no pertenece al usuario actual.")
        payload = self._owned_payload(model)
        payload.pop("id", None)
        rows = self._execute(self.client.table("feedback").insert(payload), "guardar feedback")
        return self._one(rows, Feedback) or Feedback.model_validate(payload)

    def list_feedback(self, *, status: str | None = None) -> list[Feedback]:
        query = self._query("feedback")
        if status:
            query = query.eq("status", status)
        return [Feedback.model_validate(row) for row in self._execute(query, "listar feedback")]

    def complete_feedback(self, feedback_id: str) -> Feedback:
        query = (
            self.client.table("feedback")
            .update({"status": "completed", "completed_at": datetime.now(timezone.utc).isoformat()})
            .eq("user_id", self.user_id)
            .eq("id", str(feedback_id))
        )
        rows = self._execute(
            query,
            "completar feedback",
        )
        return self._one(rows, Feedback) or next(
            (item for item in self.list_feedback() if item.id == str(feedback_id)),
            None,
        ) or self._missing("feedback", feedback_id)

    def upsert_notion_connection(self, connection: NotionConnection | dict[str, Any]) -> NotionConnection:
        model = connection if isinstance(connection, NotionConnection) else NotionConnection.model_validate(connection)
        payload = self._owned_payload(model)
        payload.pop("id", None)
        rows = self._execute(
            self.client.table("notion_connections").upsert(
                payload, on_conflict="user_id,database_id"
            ),
            "guardar conexión Notion",
        )
        return self._one(rows, NotionConnection) or NotionConnection.model_validate(payload)

    def list_notion_connections(self) -> list[NotionConnection]:
        return [
            NotionConnection.model_validate(row)
            for row in self._execute(self._query("notion_connections"), "listar conexiones Notion")
        ]
