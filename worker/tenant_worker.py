"""Tenant-isolated scrape/analyse runner. It never touches legacy files."""

from __future__ import annotations

import hashlib
import json
import re
import threading
import time
import uuid
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timezone
from io import BytesIO
from pathlib import PurePosixPath
from typing import Any, Callable, Iterable
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from utils.gemini_client import GeminiExhausted
from utils.offer_facts import REPEATED_REASON, clean_company, clean_line, clean_location, clean_text, hourly_pay, repeated, stated_salary, stated_years, with_facts
from utils.offer_rules import AREA_REASON, ELSEWHERE_REASON, OFF_PROFILE_REASON, is_remote, is_remote_job, outside_experience, required_years, workplace
from utils.tenant_repository import Job, JobRun, TenantRepository
from utils.workflow_config import WorkflowConfig
from worker.availability import OWN_SOURCE, check_jobs, is_available, is_closed, portal as checked_portal
from worker.notices import notify, pays_less
from worker.private_logs import run_private, workflow_inputs


MAX_FAILURES = 3  # Fallos seguidos de Gemini, que ya reintenta cada oferta, para dejar de insistir.
MIN_TEXT = 301  # Con menos letras no es el texto de una oferta: los resúmenes de TecnoEmpleo llegaban a 300.
# Portales cuya lista no trae el texto: (segundos entre ofertas, máximo por búsqueda); el resto entra en la siguiente.
TEXTS = {"linkedin.com": (5.0, 100), "tecnoempleo.com": (1.0, 300), "infojobs.net": (1.0, 200)}
MAX_BLOCKS = 3
MAX_ROLES = 6
REPORT_EVERY = 5  # Segundos entre avisos de progreso a la web.
MAX_SECONDS = 100 * 60  # Actions corta a las dos horas: antes de eso se deja de analizar y se cierra bien.


def _identity(url: str) -> str:
    """Hay portales que dan la misma oferta con varios enlaces: lo que no cambia es su número o su nombre."""
    match = re.match(r"https?://(?:[\w-]+\.)?linkedin\.com/jobs/view/(?:.*-)?(\d+)/?(?:\?|$)", url)
    if match:
        return f"linkedin:{match.group(1)}"
    match = re.match(r"https?://(?:www\.)?getonbrd\.com(?::\d+)?/(?:jobs|empleos)/(?:[\w-]+/)?([\w-]+)/?(?:\?|$)", url)
    if match:
        return f"getonbrd:{match.group(1)}"
    match = re.match(r"https?://(?:www\.)?tecnoempleo\.com/.*/rf-([0-9a-f]+)/?(?:\?|$)", url)
    return f"tecnoempleo:{match.group(1)}" if match else url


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


def search_profile(gemini: Any, text: str, content: dict[str, Any] | None, preferred: list[str] | None = None) -> tuple[list[str], str, bool]:
    """Puestos que buscar, descripción de la profesión y si salen de Gemini. Si falla, usa los puestos del CV."""
    known = True
    try:
        profile = gemini.analyze_cv(text)
        roles, summary, skills = list(profile.recommended_roles), profile.summary, list(profile.key_skills)
    except Exception as exc:
        print(f"[Perfil] No se pudo analizar el CV: {type(exc).__name__}")
        content, known = content or {}, False
        roles = [str(item.get("role") or "") for item in content.get("experience") or []]
        summary, skills = str(content.get("summary") or ""), []
    roles = [role for role in (preferred or roles) if role.strip()][:MAX_ROLES]
    return roles, f"Puestos: {', '.join(roles)}\nHabilidades: {', '.join(skills[:20])}\n{summary}".strip(), known


def stable_profile(repo: TenantRepository, gemini: Any, text: str, content: dict[str, Any] | None, preferred: list[str] | None = None) -> dict[str, Any]:
    """Los mismos puestos mientras no cambie el CV.

    Gemini propone otros cada vez, y en los portales que solo se saben abiertos por salir en el buscador
    las ofertas del puesto que ya no se busca desaparecían de la web.
    """
    key = _hash([text, preferred or []])
    saved = repo.last_profile(key)
    if saved:
        return saved
    roles, profession, known = search_profile(gemini, text, content, preferred)
    return {"key": key if known else "", "roles": roles, "profession": profession}


def job_years(job: Job) -> int | None:
    """Lo que dedujo la IA y, si no hay análisis, lo que dice el texto."""
    years = (job.analysis or {}).get("required_experience")
    return years if isinstance(years, int) else (job.raw_data or {}).get("required_years")


# Palabras que unen y no nombran nada.
LINKS = set("a al con de del e el en la las los o para por sin u un una y and for in of or the to with".split())
# Nivel que pide la oferta: los del CV que lo cumplen y qué falta con cualquier otro.
LEVELS = {
    "experiencia": ({"experiencia"}, "experiencia demostrada"),
    "titulo": ({"titulo"}, "tener el título terminado"),
    "estudios": ({"estudios", "titulo"}, "esos estudios"),
}
ANALYSIS_RULES = 5  # Se sube cuando cambia lo que se pide a la IA: las ofertas que ves se vuelven a analizar una vez.
ESSENTIAL_WEIGHT = 0.4  # Parte de la nota que sale de los requisitos imprescindibles; el resto es la afinidad con el puesto.
LOW_SCORE = 40  # Igual que LOW_SCORE en web/lib/jobs/query.ts: con menos nota, «Mis ofertas» la oculta.


def with_score(analysis: dict[str, Any]) -> dict[str, Any]:
    """La nota de Gemini es la afinidad; la que se enseña cuenta además los imprescindibles que cumples."""
    affinity = analysis.get("affinity", analysis["match_score"])
    essential = [bool(item.get("met")) for item in analysis.get("requirements") or [] if item.get("essential")]
    score = round((1 - ESSENTIAL_WEIGHT) * affinity + ESSENTIAL_WEIGHT * 100 * sum(essential) / len(essential)) if essential else affinity
    return {**analysis, "affinity": affinity, "match_score": score}


def _checked(job: Job) -> dict[str, Any]:
    """Lo guardado, verificado otra vez; si cae algún requisito, la nota se rehace."""
    fresh = with_facts(job, job.analysis)
    return with_score(fresh) if "affinity" in fresh and fresh.get("requirements") != job.analysis.get("requirements") else fresh


def _plain(text: str) -> str:
    return " ".join(re.findall(r"[^\W_]+", text.casefold()))


def _quoted(phrase: str, text: str) -> bool:
    """Si la frase está de verdad en el texto."""
    words, text = _plain(phrase).split(), f" {_plain(text)} "
    if not words:
        return False
    if f" {' '.join(words)} " in text:
        return True
    # Al copiar una frase larga puede saltarse alguna palabra.
    runs = [f" {' '.join(words[index:index + 3])} " for index in range(len(words) - 2)]
    return len(runs) > 1 and sum(run in text for run in runs) >= 0.7 * len(runs)


def _names(text: str) -> set[str]:
    """Palabras con significado, sin género ni plural; «C++» y «C#» no son «C»."""
    return {word.rstrip("aeos") or word for word in re.findall(r"[^\W_]+[+#]*", text.casefold()) if word not in LINKS}


def study_levels(content: dict[str, Any] | None) -> dict[str, str]:
    """Estudios del CV confirmado y si están terminados, según sus fechas."""
    levels = {}
    for item in (content or {}).get("education") or []:
        period = str(item.get("year") or "")
        end = re.search(r"(\d{4})\W*$", period)
        if end:
            levels[_plain(item["degree"])] = "titulo" if int(end[1]) <= datetime.now(timezone.utc).year else "estudios"
        elif re.search(r"\d{4}\s*[-–—]", period):  # «2022-Actualidad»
            levels[_plain(item["degree"])] = "estudios"
    return levels


def proven(requirements: list[dict[str, Any]], cv_text: str, studies: dict[str, str] | None = None, admits_students: bool = False) -> list[dict[str, Any]]:
    """Requisitos de la oferta. Solo se cumple si una frase que está en el CV lo cubre entero y con el nivel que se pide."""
    checked: dict[str, dict[str, Any]] = {}
    for item in requirements:
        text, evidence, missing = (clean_line(item[name]) for name in ("text", "evidence", "missing"))
        real = _quoted(evidence, cv_text)
        # Lo que falta tiene que ser algo que pida la oferta: «experiencia práctica» o «título finalizado» son nivel, y eso se decide abajo.
        if not real or not _names(missing) & _names(text) - _names(evidence):
            missing = ""
        needs, shows, quote = item["needs"], item["shows"], f" {_plain(evidence)} "
        if needs == "experiencia" and _names(text) <= _names(evidence):
            needs = "conocimiento"  # Solo el nombre («Python»): la oferta no pide ningún nivel.
        if needs in ("estudios", "titulo"):
            needs = "estudios" if admits_students else "titulo"
        for degree, level in (studies or {}).items():
            if f" {degree} " in quote or quote in f" {degree} ":
                shows = level
        enough, lack = LEVELS.get(needs, (None, ""))
        if real and not missing and enough and shows not in enough:
            missing = lack
        if text:
            checked.setdefault(_plain(text), {
                "text": text, "essential": bool(item["essential"]), "met": real and not missing,
                "evidence": evidence if real else "", "missing": missing,
                "needs": needs, "shows": shows,
            })
    return list(checked.values())


def analyze_job(gemini: Any, cv_text: str, job: Job, settings: WorkflowConfig, studies: dict[str, str] | None = None) -> dict[str, Any]:
    """Encaje, salario, experiencia y consejos. El CV y la carta se crean bajo demanda en la web."""
    analysis = gemini.analyze_offer(cv_text, job.title, job.description or job.title, settings.years_of_experience, job.location or "").model_dump()
    if analysis["required_experience"] < 0:
        analysis["required_experience"] = None
    admits_students = _quoted(analysis.pop("admits_students"), f"{job.title} {job.description}")
    analysis["requirements"] = proven(analysis.get("requirements") or [], cv_text, studies, admits_students)
    return {**with_score(with_facts(job, analysis)), "rules": ANALYSIS_RULES, "details_pending": False}  # Hay análisis antiguos a los que les faltaban los detalles.


def _text_portal(url: str) -> str | None:
    """El portal de `TEXTS` al que pertenece un enlace."""
    host = urlsplit(url or "").hostname or ""
    return next((name for name in TEXTS if host == name or host.endswith(f".{name}")), None)


class TenantWorker:
    def __init__(
        self,
        client: Any,
        user_id: str,
        *,
        scrapers: Iterable[Any] = (),
        analyzer: Callable[..., Any] | None = None,
        off_profile: Callable[[list[str]], set[int]] | None = None,
        profile_key: str | None = None,
        checker: Callable[[Iterable[Job]], dict[str, str]] | None = None,
        far_places: Callable[[list[str], list[str]], set[int]] | None = None,
        readers: dict[str, Callable[[str], tuple[str, str]]] | None = None,
        notifier: Callable[[TenantRepository, list[Job], WorkflowConfig], tuple[int, str]] | None = None,
        profile: dict[str, Any] | None = None,
        rules: int = 0,
        sleep: Callable[[float], None] = time.sleep,
        clock: Callable[[], float] = time.monotonic,
    ):
        self.repo = TenantRepository(client, user_id)
        self.scrapers = list(scrapers)
        self.analyzer = analyzer
        self.off_profile = off_profile
        self.profile_key = profile_key
        self.checker = checker
        self.far_places = far_places
        self.readers = readers or {}  # Portal de `TEXTS` -> cómo leer una de sus ofertas.
        self.reads: dict[str, int] = {}  # Ofertas leídas y fallos seguidos, por portal.
        self.misses: dict[str, int] = {}
        self.notifier = notifier
        self.profile = profile  # Se guarda con la búsqueda para que la siguiente busque lo mismo.
        self.rules = rules  # Los análisis hechos con reglas anteriores están incompletos.
        self.run_id: str | None = None
        self._reported = float("-inf")
        self._report_lock = threading.Lock()
        self.sleep = sleep
        self.clock = clock
        self.postponed: set[str] = set()  # Enlaces de ofertas nuevas que se quedaron sin texto.
        self.saved: dict[str, Job] = {}  # Lo guardado, por enlace. Se lee una vez: son decenas de MB.

    def _incomplete(self, job: Job) -> bool:
        return not job.analysis or bool(job.analysis.get("details_pending")) or job.analysis.get("rules", 0) < self.rules

    def _report(self, phase: str, done: int = 0, total: int = 0, found: int = 0, *, now: bool = False) -> None:
        """Cuenta a la web por dónde va. Si falla, la búsqueda sigue."""
        with self._report_lock:
            if not self.run_id or (not now and self.clock() - self._reported < REPORT_EVERY):
                return
            self._reported = self.clock()
            try:
                self.repo.update_run(self.run_id, {"stats": {"progress": {"phase": phase, "done": done, "total": total, "found": found}}})
            except Exception as exc:
                print(f"[Progreso] {type(exc).__name__}")

    def _apply(self, jobs: list[Job], updates: dict[str, Any], *, only_new: bool = False) -> None:
        """El mismo cambio en la base de datos y en lo leído. `only_new` respeta lo que acabes de marcar en la web."""
        self.repo.update_jobs([job.id for job in jobs], updates, only_new=only_new)
        for job in jobs:
            for key, value in updates.items():
                setattr(job, key, value)

    def _load_saved(self) -> None:
        self.saved = {job.canonical_url: job for job in self.repo.list_jobs()}
        self._tidy_saved()

    def _tidy_saved(self) -> None:
        """Pasa a lo guardado las mismas reglas con las que entran las ofertas nuevas."""
        groups: dict[tuple[str, str], list[Job]] = {}
        for job in self.saved.values():
            for field, clean in (("location", clean_location), ("company", clean_company), ("title", clean_line)):
                value = clean(getattr(job, field))
                if value and value != getattr(job, field):
                    groups.setdefault((field, value), []).append(job)
        for (field, value), jobs in groups.items():
            self._apply(jobs, {field: value})
        fixed = 0
        for job in self.saved.values():
            if job.archived or not is_available(job):
                continue  # Si vuelve a salir, entrará ya limpia.
            fresh = {"description": clean_text(job.description), "analysis": _checked(job) if job.analysis else job.analysis}
            if fresh["analysis"] and "estimated_salary" not in fresh["analysis"]:  # De cuando la ficha se pedía aparte.
                fresh["analysis"] = {**fresh["analysis"], "details_pending": True}
            changes = {field: value for field, value in fresh.items() if value != getattr(job, field)}
            if changes:
                self._apply([job], changes)
                fixed += 1
        print(f"[Datos] {sum(map(len, groups.values()))} nombres y lugares corregidos y {fixed} fichas")

    @staticmethod
    def _portal_of(scraper: Any) -> int:
        """Las consultas de un mismo portal, una por puesto, comparten buscador."""
        return id(getattr(scraper, "scraper", scraper))

    def _read_portals(self, locations: list[str]) -> list[tuple[list[dict[str, Any]], str]]:
        """Ofertas y fallo de cada buscador. Cada portal va a su ritmo, pero no espera a los demás."""
        portals: dict[int, list[int]] = {}
        for index, scraper in enumerate(self.scrapers):
            portals.setdefault(self._portal_of(scraper), []).append(index)
        found: list[tuple[list[dict[str, Any]], str]] = [([], "")] * len(self.scrapers)
        done: list[int] = []
        self._report("portals", 0, len(self.scrapers), now=True)

        def read(indexes: list[int]) -> None:
            for index in indexes:
                try:
                    found[index] = (self.scrapers[index].scrape_jobs("", locations) or [], "")
                except Exception as exc:
                    print(f"[Scraper] Error aislado: {exc}")
                    found[index] = ([], str(exc)[:200] or type(exc).__name__)
                done.append(index)
                self._report("portals", len(done), len(self.scrapers), sum(len(results) for results, _ in found))

        if portals:
            with ThreadPoolExecutor(max_workers=len(portals)) as pool:
                list(pool.map(read, portals.values()))
        return found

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
        fresh = [job for job in unique if job.canonical_url not in self.saved]
        verdicts = self._judge(fresh)
        dropped = {fresh[index].canonical_url for index, off in verdicts.items() if off}
        for index, off in verdicts.items():
            if not off:
                fresh[index].profile_key = self.profile_key
        return [job for job in unique if job.canonical_url not in dropped]

    def _match_saved(self, jobs: list[Job]) -> None:
        """Da a cada oferta ya guardada el enlace con el que se guardó, para no repetirla."""
        copies: dict[str, list[Job]] = {}
        for job in self.saved.values():
            copies.setdefault(_identity(job.canonical_url), []).append(job)
        repeated: list[Job] = []
        for group in copies.values():
            # Se queda la que tenga tu candidatura; si no, la que se pueda comprobar y ya esté analizada.
            group.sort(key=lambda job: (job.status != "Nuevo", not is_closed(job), bool(checked_portal(job.canonical_url)), bool(job.analysis), job.last_seen_at or ""), reverse=True)
            repeated += [job for job in group[1:] if job.status == "Nuevo" and not is_closed(job)]
        self._apply(repeated, {**self._closed(), "invalid_reason": "Repetida"}, only_new=True)
        for job in jobs:
            group = copies.get(_identity(job.canonical_url))
            if group:
                job.canonical_url = group[0].canonical_url

    def _drop_elsewhere(self, jobs: list[Job]) -> list[Job]:
        """Las que su portal da por imposibles desde tus lugares: las nuevas no entran y las guardadas se archivan."""
        ready, away, back = [], [], []
        for job in jobs:
            elsewhere = getattr(job, "elsewhere", False)
            old = self.saved.get(job.canonical_url)
            if elsewhere and not old:
                continue
            if old and elsewhere and not old.archived and old.status == "Nuevo":
                away.append(old)
            elif old and not elsewhere and old.archived and old.archive_reason == ELSEWHERE_REASON:
                back.append(old)
            ready.append(job)
        self._apply(away, {"archived": True, "archive_reason": ELSEWHERE_REASON}, only_new=True)
        self._apply(back, {"archived": False, "archive_reason": None})
        print(f"[Lugar] {len(jobs) - len(ready)} descartadas, {len(away)} archivadas y {len(back)} recuperadas")
        return ready

    def _add_texts(self, jobs: list[Job]) -> list[Job]:
        """Pone el texto a las ofertas que llegan sin él. Las nuevas que sigan sin texto esperan a otra búsqueda."""
        ready: list[Job] = []
        for job in jobs:
            if job.description or _text_portal(job.canonical_url) not in self.readers:
                ready.append(job)
                continue
            old = self.saved.get(job.canonical_url)
            text = (old.description or "") if old else ""
            if len(text) < MIN_TEXT and not (old and old.archived):
                fresh, state = self._read(job.canonical_url)
                if state == "closed":
                    if old:
                        self._apply([old], self._closed())
                    continue
                if state == "open":
                    job.last_seen_at = datetime.now(timezone.utc).isoformat()
                text = fresh or text
            if text or old:
                self._set_text(job, text)
                ready.append(job)
            else:
                self.postponed.add(job.canonical_url)
        print(f"[Textos] {self.reads} leídos y {len(self.postponed)} ofertas aplazadas")
        return ready

    def _read(self, url: str) -> tuple[str, str]:
        """Texto y estado de una oferta; vacío si su portal ha llegado al máximo o deja de responder."""
        name = _text_portal(url)
        pause, limit = TEXTS[name]
        done = self.reads.get(name, 0)
        if done >= limit or self.misses.get(name, 0) >= MAX_BLOCKS:
            return "", "unknown"
        if done:
            self.sleep(pause)
        self.reads[name] = done + 1
        text, state = self.readers[name](url)
        self.misses[name] = 0 if text or state == "closed" else self.misses.get(name, 0) + 1
        return text, state

    def _complete_texts(self) -> list[Job]:
        """Ofertas a la vista que se guardaron sin su texto entero y no han salido en esta búsqueda."""
        completed = []
        for job in list(self.saved.values()):
            if job.archived or not is_available(job) or len(job.description or "") >= MIN_TEXT or _text_portal(job.canonical_url) not in self.readers:
                continue
            text, state = self._read(job.canonical_url)
            if state == "closed":
                self._apply([job], self._closed())
            elif text and text != job.description:
                self._set_text(job, text)
                self._apply([job], {key: getattr(job, key, None) for key in ("description", "raw_data", "salary_min", "salary_max")})
                completed.append(job)
        return completed

    @staticmethod
    def _set_text(job: Job, text: str) -> None:
        """Pone el texto y lo que dice la ficha del portal."""
        job.description = clean_text(text)
        years, salary = stated_years(job.description), stated_salary(job.description)
        if years is not None:
            job.raw_data = {**(job.raw_data or {}), "required_years": years}
        if salary:
            job.salary_min, job.salary_max = salary

    def _hide_repeated(self) -> None:
        """La misma oferta en varios portales se enseña una vez; si la que se ve deja de estar, vuelve la otra."""
        def counts(job: Job) -> bool:
            if job.archived and "manual" in (job.archive_reason or "").lower():
                return not is_closed(job)
            return is_available(job) and (not job.archived or job.archive_reason == REPEATED_REASON)

        jobs = sorted(
            (job for job in self.saved.values() if counts(job)),
            key=lambda job: (job.status == "Nuevo", job.archive_reason == REPEATED_REASON, not job.archived, not checked_portal(job.canonical_url), not job.analysis, job.canonical_url),
        )
        copies = {job.canonical_url for job in repeated(jobs)}
        away = [job for job in jobs if job.canonical_url in copies and not job.archived and job.status == "Nuevo"]
        back = [job for job in jobs if job.canonical_url not in copies and job.archived and job.archive_reason == REPEATED_REASON]
        self._apply(away, {"archived": True, "archive_reason": REPEATED_REASON}, only_new=True)
        self._apply(back, {"archived": False, "archive_reason": None})
        print(f"[Repetidas] {len(away)} archivadas y {len(back)} recuperadas")

    def _keep_hourly_pay(self) -> None:
        """El sueldo por hora de las que aún no tienen análisis, que es donde lo lee la web."""
        for job in self.saved.values():
            if job.analysis:
                continue
            pay = hourly_pay(job)
            if pay != (job.raw_data or {}).get("shown_hourly_pay"):
                self._apply([job], {"raw_data": {**(job.raw_data or {}), "shown_hourly_pay": pay}})

    def _filter_area(self, locations: list[str]) -> None:
        """Archiva lo que queda lejos de tus lugares y recupera lo que ya no. Si Gemini falla, no cambia nada."""
        if not self.far_places:
            return
        wanted = [place for place in locations if not is_remote(place)]
        jobs = [
            job for job in self.saved.values()
            if job.status == "Nuevo" and is_available(job) and (not job.archived or job.archive_reason == AREA_REASON)
        ]

        where = {job.canonical_url: workplace(job.title, job.location, wanted) for job in jobs}

        def near(job: Job) -> bool:
            place = where[job.canonical_url].casefold()
            return not place or any(city.casefold() in place for city in wanted) or is_remote_job(job.title, job.location, job.description)

        places = sorted({where[job.canonical_url] for job in jobs if wanted and not near(job)})
        try:
            far = {places[index] for index in self.far_places(wanted, places)} if places else set()
        except Exception as exc:
            print(f"[Zona] Sin revisar: {type(exc).__name__}")
            return
        away = [job for job in jobs if not job.archived and where[job.canonical_url] in far and not near(job)]
        back = [job for job in jobs if job.archived and (where[job.canonical_url] not in far or near(job))]
        self._apply(away, {"archived": True, "archive_reason": AREA_REASON}, only_new=True)
        self._apply(back, {"archived": False, "archive_reason": None})
        print(f"[Zona] {len(away)} archivadas y {len(back)} recuperadas")

    @staticmethod
    def _closed() -> dict[str, Any]:
        return {"sync_status": "closed", "invalidated_at": datetime.now(timezone.utc).isoformat(), "invalid_reason": "Ya no admite solicitudes"}

    def _refresh_saved(self) -> None:
        """Comprueba qué sigue abierto y archiva lo guardado que es de otro sector."""
        if not self.checker and not self.off_profile:
            return
        jobs = list(self.saved.values())
        now = datetime.now(timezone.utc).isoformat()
        states = self.checker(jobs) if self.checker else {}
        opened = [job for job in jobs if states.get(job.id) == "open"]
        closed = [job for job in jobs if states.get(job.id) == "closed"]
        self._apply(opened, {"sync_status": "active", "last_seen_at": now, "invalidated_at": None, "invalid_reason": None})
        self._apply(closed, self._closed())
        print(f"[Disponibilidad] {len(opened)} abiertas y {len(closed)} cerradas")

        visible = [job for job in jobs if is_available(job)]
        for job in visible:
            years = required_years(job.title, job.description) if job_years(job) is None else None
            if years is not None:
                self._apply([job], {"raw_data": {**job.raw_data, "required_years": years}})

        # Lo que archivó el usuario o tiene una candidatura en marcha no se toca.
        pending = [
            job for job in visible
            if job.profile_key != self.profile_key and job.status == "Nuevo"
            and (not job.archived or job.archive_reason == OFF_PROFILE_REASON)
        ]
        verdicts = self._judge(pending)
        off = [pending[index] for index, value in verdicts.items() if value]
        back = [pending[index] for index, value in verdicts.items() if not value and pending[index].archived]
        fine = [pending[index] for index, value in verdicts.items() if not value and not pending[index].archived]
        self._apply(off, {"archived": True, "archive_reason": OFF_PROFILE_REASON, "profile_key": self.profile_key}, only_new=True)
        self._apply(back, {"archived": False, "archive_reason": None, "profile_key": self.profile_key})
        self._apply(fine, {"profile_key": self.profile_key})
        print(f"[Perfil] {len(off)} archivadas por ser de otro sector y {len(back)} recuperadas")

    def run(self, config: WorkflowConfig | dict[str, Any] | None = None, *, reanalyze: bool | None = None) -> dict[str, int]:
        settings = WorkflowConfig.from_mapping(config)
        do_reanalyze = settings.reanalyze if reanalyze is None else reanalyze
        started = self.clock()
        run = self.repo.start_run(uuid.uuid4().hex)  # Una fila por búsqueda: así queda el historial.
        if not run:
            print("[Búsqueda] Ya hay otra en marcha")  # Dos a la vez se pisan y gastan el doble de cuota.
            return {"errors": 0}
        self.run_id = run.id
        progress: dict[str, Any] = {"stats": {}, "errors": []}
        try:
            self._run(run, settings, do_reanalyze, started, progress)
            if not settings.offer_id:
                self._notify(settings, progress)
        except BaseException as exc:  # También cuando Actions la corta o se cancela a mano.
            reason = str(exc) if isinstance(exc, Exception) else "Se cortó antes de terminar"
            self.repo.finish_run(run.id, status="failed", stats=progress["stats"], errors=[*progress["errors"], reason])
            raise
        self.repo.finish_run(run.id, status="completed", stats=progress["stats"], errors=progress["errors"])
        counts = {key: value for key, value in progress["stats"].items() if isinstance(value, int)}  # Las consultas dicen tu profesión: no van al registro público.
        return {**counts, "errors": len(progress["errors"])}

    def _notify(self, settings: WorkflowConfig, progress: dict[str, Any]) -> None:
        """Un aviso que falla no estropea la búsqueda."""
        if not self.notifier:
            return
        try:
            progress["stats"]["notified"], problem = self.notifier(self.repo, list(self.saved.values()), settings)
        except Exception as exc:
            problem = type(exc).__name__
        if problem:
            progress["errors"].append(f"Telegram: no se pudo enviar el aviso ({problem})")

    def _run(self, run: JobRun, settings: WorkflowConfig, do_reanalyze: bool, started: float, progress: dict[str, Any]) -> None:
        collected: list[dict[str, Any]] = []
        completed_sources: set[str] = set()
        searched: dict[str, str] = {}
        errors: list[str] = progress["errors"]
        known: set[str] | None = None  # Enlaces que ya estaban guardados.
        if settings.offer_id:  # Solo la que acabas de pegar: sin portales ni filtros sobre lo demás.
            job = self.repo.get_job(settings.offer_id)
            self.saved = {job.canonical_url: job} if job else {}
            saved = list(self.saved.values())
        elif not do_reanalyze:
            found = self._read_portals(settings.locations)
            self._report("review", now=True)
            self._load_saved()
            known = set(self.saved)
            portals: dict[str, str] = {}  # Portal sin ofertas todavía -> motivo.
            productive: set[str] = set()
            blocked: dict[str, str] = {}  # Portal que dejó de responder a mitad -> motivo.
            # El tope es por consulta, pero hay portales que con la primera lo leen todo: gastan el de las demás.
            room = Counter(self._portal_of(scraper) for scraper in self.scrapers)
            for scraper, (results, failure) in zip(self.scrapers, found):
                collected.extend(results[: settings.max_jobs_per_scraper * room[self._portal_of(scraper)]])
                for item in results:
                    source = str(item.get("source", "")).split("/", 1)[0]
                    if source and not getattr(scraper, "blocked", None):  # A medias no se sabe qué falta.
                        completed_sources.add(source)
                    productive.add(str(item.get("source", "")))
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
            self._match_saved(jobs)
            observed_urls = {job.canonical_url for job in jobs}
            saved = self.repo.sync_jobs(run.id, self._add_texts(self._drop_off_profile(self._drop_elsewhere(jobs))), self.saved)
            # Una consulta con ofertas aplazadas no cuenta como hecha: la próxima vez hay que volver a verlas.
            for scraper in self.scrapers:
                searched.update({key: moment for key, (moment, links) in getattr(scraper, "searched", {}).items() if not links & self.postponed})
            self.saved.update({job.canonical_url: job for job in saved})
            self.repo.mark_missing(observed_urls, completed_sources, self.saved.values())
            self._refresh_saved()
            self._filter_area(settings.locations)
            completed = {job.id for job in self._complete_texts()}
            self._hide_repeated()
            if self.checker:  # Las que se quedaron sin analizar otro día, aunque hoy no hayan salido.
                seen = {job.id for job in saved}
                saved += [job for job in self.saved.values() if job.id not in seen and (self._incomplete(job) or job.id in completed) and is_available(job)]
        else:
            self._report("review", now=True)
            self._load_saved()
            self._refresh_saved()
            self._filter_area(settings.locations)
            saved = [job for job in self.saved.values() if not self.checker or is_available(job)]

        stats = progress["stats"] = {"found": len(saved), "analyzed": 0, "cached": 0}
        if searched:
            stats["searched"] = searched
        if self.profile and self.profile["key"]:
            stats["profile"] = self.profile
        failures = waiting = 0  # Fallos seguidos de Gemini y ofertas que se quedan esperando.
        late = False
        limit = settings.reanalysis_limit if do_reanalyze else settings.max_gemini_jobs
        todo: list[tuple[Job, str]] = []
        # Primero lo que no tiene nota y luego lo que mejor encaja: es lo que antes vas a mirar.
        for job in sorted(saved, key=lambda job: (bool(job.analysis), -((job.analysis or {}).get("match_score") or 0))):
            if is_closed(job) or job.archived or (self.checker and not is_available(job)):
                continue
            # Cambiar la configuración no repite el análisis; cambiar de CV, solo si pides volver a analizar.
            content_hash = _hash({"title": job.title, "company": job.company, "description": job.description, "url": job.canonical_url})
            changed = bool(job.analysis) and job.content_hash != content_hash
            # Si el texto ha cambiado, los años que se dedujeron del anterior ya no valen.
            if not changed and job.source != OWN_SOURCE and outside_experience(job_years(job), settings.min_offer_experience, settings.max_offer_experience):
                continue
            old_cv = do_reanalyze and self.profile_key and job.analysis_hash != self.profile_key
            if job.content_hash == content_hash and not self._incomplete(job) and not old_cv:
                stats["cached"] += 1
                self._rescore(job, errors)
                continue
            if self.analyzer:
                todo.append((job, content_hash))

        total = min(len(todo), limit) if limit else len(todo)
        self._report("analyze", 0, total, now=True)
        for job, content_hash in todo:
            late = late or self.clock() - started > MAX_SECONDS
            if late or failures >= MAX_FAILURES:
                waiting += 1
                continue
            try:
                result = self.analyzer(job, settings)
                fresh = result.model_dump() if hasattr(result, "model_dump") else dict(result)
                # Conserva lo que generaron versiones anteriores, como cartas ya escritas.
                analysis = {**(job.analysis or {}), **fresh}
                if "details_pending" not in fresh:
                    analysis.pop("details_pending", None)
                if not job.analysis:
                    analysis["scored_at"] = datetime.now(timezone.utc).isoformat()  # Así el aviso sabe cuáles son nuevas.
                self.repo.save_analysis_cache(job.id, content_hash, self.profile_key or "", analysis)
                job.analysis = analysis
                stats["analyzed"] += 1
                failures = 0
            except GeminiExhausted as exc:
                failures = MAX_FAILURES
                waiting += 1
                errors.append(str(exc))
            except Exception as exc:
                failures += 1
                errors.append(f"{job.canonical_url}: {exc}")
            self._report("analyze", stats["analyzed"], total)
            if limit and stats["analyzed"] >= limit:
                break
        self._keep_hourly_pay()
        if known is not None:
            stats["new"] = sum(self._shown(job, settings) for url, job in self.saved.items() if url not in known)
        if waiting:
            reason = "Se acabó el tiempo" if late else "Gemini ha dejado de responder"
            errors.append(f"{reason}: {waiting} ofertas esperan a la próxima búsqueda")

    def _rescore(self, job: Job, errors: list[str]) -> None:
        """Pasa a la nota de ahora lo ya analizado con estas reglas, sin volver a preguntar a Gemini."""
        analysis = job.analysis or {}
        if not self.rules or analysis.get("rules", 0) < self.rules or "affinity" in analysis or analysis.get("match_score") is None:
            return
        try:
            fresh = with_score(analysis)
            self.repo.save_analysis_cache(job.id, job.content_hash, job.analysis_hash or "", fresh)
            job.analysis = fresh
        except Exception as exc:
            errors.append(f"{job.canonical_url}: {exc}")

    @staticmethod
    def _shown(job: Job, settings: WorkflowConfig) -> bool:
        """Si saldrá en «Mis ofertas» con la configuración guardada."""
        return (
            bool(job.analysis) and not job.archived and is_available(job) and not pays_less(job, settings.min_salary)
            and (job.status != "Nuevo" or (job.analysis.get("match_score") or 0) >= LOW_SCORE)
            and not outside_experience(job_years(job), settings.min_offer_experience, settings.max_offer_experience)
        )

    @staticmethod
    def _normalize(item: dict[str, Any]) -> Job:
        data = dict(item)
        link = data.pop("canonical_url", data.pop("link", ""))
        # Hay portales cuyas condiciones piden enlazar a su página tal como la dan.
        data["canonical_url"] = link if data.pop("keep_link", False) else TenantWorker._canonical_url(link)
        data.setdefault("source_job_id", data["canonical_url"])
        data.setdefault("raw_data", dict(item))
        for field, clean in (("title", clean_line), ("company", clean_company), ("location", clean_location), ("description", clean_text)):
            if data.get(field):
                data[field] = clean(str(data[field]))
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
    from utils.supabase_client import create_server_client

    user_id, raw_config = workflow_inputs()
    if not user_id:
        raise SystemExit("Falta el usuario de la búsqueda.")
    client = create_server_client()
    try:
        settings = WorkflowConfig.model_validate(raw_config)
        worker = _build(client, user_id, settings)
    except BaseException as exc:
        TenantRepository(client, user_id).fail_queued(str(exc) if isinstance(exc, SystemExit) else type(exc).__name__)
        raise
    return worker.run(settings)


def _build(client: Any, user_id: str, settings: WorkflowConfig) -> TenantWorker:
    from scrapers.jobspy_scraper import JobSpyScraper
    from utils.gemini_client import GeminiClient
    from utils.cv_storage import CVStorage

    gemini = GeminiClient()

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

    from scrapers.himalayas_scraper import HimalayasScraper
    from scrapers.infojobs_scraper import InfoJobsScraper
    from scrapers.linkedin_scraper import LinkedInScraper
    from scrapers.remotive_scraper import RemotiveScraper
    from scrapers.company_scraper import CompanyScraper, companies_due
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
    profile = stable_profile(repository, gemini, text, confirmed, worker_profile.preferences.get("roles"))
    roles, profession = _expand_search_roles(profile["roles"]), profile["profession"]
    if not roles:
        raise SystemExit("No se pudo saber qué puestos buscar a partir del CV.")
    print(f"[Perfil] Consultas de puestos ({len(roles)}): {', '.join(roles)}")

    scraper_classes = [
        InfoJobsScraper, lambda: LinkedInScraper(last=repository.last_searches()), RemotiveScraper,
        TecnoJobsScraper, GetOnBoardScraper, lambda: HimalayasScraper(max_years=settings.max_offer_experience),
        lambda: CompanyScraper(companies_due(repository.known_companies(), date.today().toordinal())),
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

        @property
        def searched(self):
            return getattr(self.scraper, "searched", {})

        def scrape_jobs(self, _query, locations):
            return self.scraper.scrape_jobs(self.role, locations)

    # Cada portal lee sus puestos en fila; el que puede cortar a mitad decide por cuáles empieza.
    role_scrapers = [
        RoleScraper(scraper, role) for scraper in scrapers
        for role in (scraper.order(roles, settings.locations) if hasattr(scraper, "order") else roles)
    ]
    worker = TenantWorker(
        client,
        user_id,
        scrapers=role_scrapers,
        analyzer=lambda job, config: analyze_job(gemini, text, job, config, study_levels(confirmed)),
        off_profile=lambda titles: gemini.off_profile_titles(profession, titles),
        profile_key=_hash(text),
        checker=check_jobs,
        notifier=notify,
        profile=profile,
        rules=ANALYSIS_RULES,
        far_places=gemini.far_places,
        # InfoJobs solo da el texto aparte por su API; leyendo la web ya viene en la lista.
        readers={name: scraper.read_offer for scraper in scrapers for name in TEXTS
                 if name.split(".")[0] == scraper.portals[0].lower() and getattr(scraper, "api", True)},
    )
    return worker


if __name__ == "__main__":
    raise SystemExit(run_private(main))
