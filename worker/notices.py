"""Aviso de Telegram al acabar una búsqueda: ofertas nuevas que encajan y candidaturas sin respuesta."""

from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from html import escape
from typing import Any, Callable, Iterable

import httpx

from utils.offer_rules import outside_experience
from utils.tenant_repository import Job, TenantRepository
from utils.workflow_config import WorkflowConfig
from worker.availability import is_available

WEB = "https://jobfinderassistant.vercel.app"
EVERY = timedelta(hours=20)  # Una vez al día, aunque la hora de la búsqueda baile un poco.
MAX_OFFERS = 10
REMINDER_DAYS = 5  # Como en `web/lib/jobs/query.ts`.


def _date(value: Any) -> datetime | None:
    try:
        date = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    except ValueError:
        return None
    return date if date.tzinfo else date.replace(tzinfo=timezone.utc)


def _pays_less(job: Job, minimum: int | None) -> bool:
    """Solo cuenta un sueldo anual publicado, y por su tope."""
    stated = float(getattr(job, "salary_max", None) or getattr(job, "salary_min", None) or 0)
    return minimum is not None and 5000 <= stated < minimum


def new_offers(jobs: Iterable[Job], settings: WorkflowConfig, min_score: int, since: datetime, now: datetime) -> list[Job]:
    """Las que verías en «Mis ofertas» y se han puntuado por primera vez desde el último aviso."""
    found = []
    for job in jobs:
        analysis = job.analysis or {}
        scored = _date(analysis.get("scored_at"))
        if job.status != "Nuevo" or job.archived or not scored or scored <= since or (analysis.get("match_score") or 0) < min_score:
            continue
        if is_available(job, now) and not _pays_less(job, settings.min_salary) and not outside_experience(
            analysis.get("required_experience"), settings.min_offer_experience, settings.max_offer_experience
        ):
            found.append(job)
    return sorted(found, key=lambda job: -job.analysis["match_score"])


def due_applications(jobs: Iterable[Job], applications: dict[str, Any], since: datetime | None, now: datetime) -> list[Job]:
    """Las que han cumplido los días sin respuesta desde el último aviso: cada una se recuerda una vez."""
    due = []
    for job in jobs:
        entry = applications.get(str(job.id)) or {}
        dates = [date for date in (_date(entry.get("since")), _date(entry.get("followed_at"))) if date]
        if job.status == "Aplicado" and not job.archived and dates:
            moment = max(dates) + timedelta(days=REMINDER_DAYS)
            if moment <= now and (since is None or moment > since):
                due.append(job)
    return due


def message(offers: list[Job], due: list[Job]) -> str:
    def line(job: Job, detail: str = "") -> str:
        title, company = escape(job.title[:100]), escape(job.company[:60])
        link = f'<a href="{escape(job.canonical_url)}">{title}</a>' if job.canonical_url.startswith(("https://", "http://")) and len(job.canonical_url) < 300 else title
        return "- " + ", ".join(part for part in (link, company, detail) if part)

    parts = []
    if offers:
        listed = [line(job, f"{job.analysis['match_score']} %") for job in offers[:MAX_OFFERS]]
        more = [f"y {len(offers) - MAX_OFFERS} más"] if len(offers) > MAX_OFFERS else []
        parts.append("\n".join([f"<b>Ofertas nuevas que encajan contigo: {len(offers)}</b>", *listed, *more]))
    if due:
        listed = [line(job) for job in due[:MAX_OFFERS]]
        parts.append("\n".join([f"<b>Llevan {REMINDER_DAYS} días sin respuesta. Es buen momento para escribirles:</b>", *listed]))
    return "\n\n".join([*parts, f'<a href="{WEB}">Abrir JobFinder</a>'])


def send_telegram(token: str, chat: int, text: str) -> str:
    """Motivo del fallo, o vacío. Sin la dirección en el mensaje: lleva la clave del bot."""
    try:
        response = httpx.post(
            f"https://api.telegram.org/bot{token}/sendMessage",
            json={"chat_id": chat, "text": text, "parse_mode": "HTML", "link_preview_options": {"is_disabled": True}},
            timeout=20,
        )
    except httpx.HTTPError as exc:
        return f"error de conexión: {type(exc).__name__}"
    return "" if response.status_code == 200 else f"error {response.status_code}"


def notify(
    repo: TenantRepository, jobs: list[Job], settings: WorkflowConfig, *, token: str | None = None,
    send: Callable[[str, int, str], str] = send_telegram, now: datetime | None = None,
) -> tuple[int, str]:
    """Cuántos avisos lleva el mensaje enviado (0 si no tocaba) y, si falló, por qué."""
    token = os.getenv("TELEGRAM_BOT_TOKEN", "").strip() if token is None else token
    profile = repo.get_profile()
    preferences = profile.preferences if profile else {}
    options = preferences.get("notify") or {}
    chat = options.get("telegram_chat")
    if not token or not isinstance(chat, int):
        return 0, ""
    now = now or datetime.now(timezone.utc)
    sent = [date for run in repo.list_runs() if run.stats.get("notified") and (date := _date(run.finished_at))]
    last = max(sent, default=None)
    if last and now - last < EVERY:
        return 0, ""
    offers = new_offers(jobs, settings, int(options.get("min_score", 70)), last or now - timedelta(days=1), now)
    due = due_applications(jobs, preferences.get("applications") or {}, last, now)
    if not offers and not due:
        return 0, ""
    problem = send(token, chat, message(offers, due))
    return (0, problem) if problem else (len(offers) + len(due), "")
