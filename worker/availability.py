"""Comprueba si una oferta admite solicitudes en su portal. Mismas reglas que `web/lib/jobs/availability.ts`.

En los portales de `PORTALS` solo cuenta como confirmación (`last_seen_at`) abrir la página de la oferta:
los buscadores siguen listando ofertas ya cerradas. En los demás, que siga saliendo en la última búsqueda.
"""

from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Iterable
from urllib.parse import urlsplit

FRESH_DAYS = 2
OWN_SOURCE = "Añadida por ti"  # Igual que en web/lib/jobs/own.ts.
RECHECK_HOURS = 24  # Por debajo de FRESH_DAYS, para que no se escondan; más a menudo eran consultas de más.
# Portal: (segundos entre peticiones, máximo por búsqueda). Indeed e InfoJobs bloquean la comprobación.
PORTALS = {
    "linkedin.com": (3.0, 100),
    "tecnoempleo.com": (1.0, 300),
    "getonbrd.com": (1.0, 300),
    "remotive.com": (1.0, 100),
}
CLOSED_TEXT = ("no longer accepting applications", "ya no se aceptan solicitudes", "closed-job__flavor")
# El botón de solicitar de cada portal; no depende del idioma de la página.
APPLY_MARKS = ("public_jobs_apply-link", 'href="#apply"', 'value="inscribirme a oferta"', "processapplyclick(this)")
_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Accept-Language": "en",
}
MAX_BLOCKS = 3
COOLDOWN = 90  # Segundos de espera cuando un portal pide ir más despacio.
MAX_WAITS = 4


def portal(url: str) -> str | None:
    parsed = urlsplit(url or "")
    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or ":" in parsed.netloc:
        return None
    return next((name for name in PORTALS if host == name or host.endswith(f".{name}")), None)


def classify(status: int, final_url: str, body: str) -> str:
    """«unknown» ante cualquier duda: un bloqueo no significa que la oferta esté cerrada."""
    if status in (404, 410) or "expired_jd_redirect" in final_url:
        return "closed"
    if status != 200:
        return "unknown"
    text = body.lower()
    if any(marker in text for marker in CLOSED_TEXT):
        return "closed"
    return "open" if any(mark in text for mark in APPLY_MARKS) else "unknown"


def is_available(job: Any, now: datetime | None = None) -> bool:
    if is_closed(job) or (job.sync_status == "missing" and not portal(job.canonical_url)):
        return False
    if getattr(job, "source", "") == OWN_SOURCE:  # No sale en ninguna búsqueda, así que no caduca.
        return True
    return _seen(job) >= (now or datetime.now(timezone.utc)) - timedelta(days=FRESH_DAYS)


def is_closed(job: Any) -> bool:
    return job.sync_status in ("closed", "invalidated_by_user")


def _seen(job: Any) -> datetime:
    try:
        value = datetime.fromisoformat(str(job.last_seen_at).replace("Z", "+00:00"))
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    except ValueError:
        return datetime.min.replace(tzinfo=timezone.utc)


def _fetch(url: str) -> tuple[int, str, str]:
    import httpx

    response = httpx.get(url, headers=_HEADERS, timeout=20, follow_redirects=True)
    return response.status_code, str(response.url), response.text


def check_jobs(
    jobs: Iterable[Any],
    *,
    fetch: Callable[[str], tuple[int, str, str]] = _fetch,
    sleep: Callable[[float], None] = time.sleep,
) -> dict[str, str]:
    """Devuelve {id: "open" | "closed"}; lo que no se pudo saber no aparece."""
    recent = datetime.now(timezone.utc) - timedelta(hours=RECHECK_HOURS)
    groups: dict[str, list[Any]] = {}
    for job in jobs:
        name = portal(job.canonical_url)
        if name and not job.archived and not is_closed(job) and _seen(job) < recent:
            groups.setdefault(name, []).append(job)

    def score(job: Any) -> float:
        value = (job.analysis or {}).get("match_score")
        return value if isinstance(value, (int, float)) else -1

    def run(name: str) -> dict[str, str]:
        delay, limit = PORTALS[name]
        # Primero lo que se está enseñando, luego lo nuevo y después lo que mejor encaja.
        queue = sorted(groups[name], key=lambda job: (not is_available(job), bool(job.last_seen_at), -score(job)))[:limit]
        states: dict[str, str] = {}
        blocks = waits = 0
        for index, job in enumerate(queue):
            if index:
                sleep(delay)
            try:
                answer = fetch(job.canonical_url)
                while answer[0] == 429 and waits < MAX_WAITS:
                    waits += 1
                    sleep(COOLDOWN)
                    answer = fetch(job.canonical_url)
                state = classify(*answer)
            except Exception:
                state = "unknown"
            blocks = blocks + 1 if state == "unknown" else 0
            if blocks >= MAX_BLOCKS:
                break
            if state != "unknown":
                states[job.id] = state
        return states

    result: dict[str, str] = {}
    if groups:
        with ThreadPoolExecutor(max_workers=len(groups)) as pool:
            for states in pool.map(run, groups):
                result.update(states)
    return result
