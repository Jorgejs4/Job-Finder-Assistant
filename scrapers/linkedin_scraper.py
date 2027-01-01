import math
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List

import httpx
from bs4 import BeautifulSoup

import config
from scrapers.base_scraper import BaseScraper, block_reason
from worker.availability import classify


class LinkedInScraper(BaseScraper):
    """Busca en LinkedIn con JobSpy, que lee todas las páginas de resultados.

    LinkedIn corta a quien pregunta deprisa: se piden pocas ofertas de cada puesto, para que haya
    de todos, y tras un corte se espera y se sigue donde iba. Gastadas las esperas, se deja hasta
    la siguiente búsqueda. Cada búsqueda hace solo `MAX_QUERIES` consultas, las que más llevan esperando:
    como cada una pide todo lo publicado desde la anterior, las demás no pierden ofertas, solo tardan más. La lista no trae el texto de cada oferta: `read_offer` lo lee aparte,
    para pedir solo el de las que interesan.

    De cada consulta ya completada (`last`) solo se pide lo publicado desde entonces: repetir el
    último mes cada 12 horas gastaba en ofertas ya guardadas las consultas que LinkedIn admite.
    """

    portals = ["LinkedIn"]
    PAUSE = 15  # Segundos entre búsquedas; entre páginas ya espera JobSpy.
    COOLDOWN = 90  # Segundos de espera tras un corte.
    MAX_WAITS = 4  # Esperas al buscar y, aparte, al leer textos.
    MAX_QUERIES = 4  # Por búsqueda; con todas a la vez LinkedIn cortaba casi al empezar.
    MAX_JOBS = 40  # Por puesto y lugar.
    MARGIN = timedelta(hours=24)  # LinkedIn tarda en listar algunas ofertas: las ventanas se pisan.
    DISTANCE = 25  # Millas, lo mismo que usa la web de LinkedIn.

    def __init__(self, *, last: Dict[str, str] | None = None, search: Callable[..., Any] | None = None, sleep: Callable[[float], None] = time.sleep):
        super().__init__()
        self._search, self._sleep = search, sleep
        self._last = last or {}
        self.searched: Dict[str, tuple[str, set[str]]] = {}  # Consulta completada -> cuándo y qué ofertas dio.
        self._started = self._stopped = False
        self._queries = 0
        self._waits = {"search": self.MAX_WAITS, "text": self.MAX_WAITS}

    def _wait(self, task: str) -> bool:
        """Espera a que LinkedIn vuelva a responder. Falso si ya no quedan esperas."""
        if not self._waits[task]:
            return False
        self._waits[task] -= 1
        self._sleep(self.COOLDOWN)
        return True

    @staticmethod
    def _query(role: str, place: str) -> tuple[str, str, str]:
        """Lo que se pide para un puesto en un lugar, y el nombre con el que se recuerda la consulta."""
        remote = place.strip().lower() in {"remoto", "remote"}
        # JobSpy no sabe filtrar LinkedIn por teletrabajo: se pide en el texto y dentro de España.
        query = f"{role} remoto" if remote else role
        location = "España" if remote else config.get_location_for("linkedin", place)
        return query, location, f"{query} | {location}"

    def order(self, roles: List[str], locations: List[str]) -> List[str]:
        """Primero los puestos que llevan más tiempo sin completarse: tras un corte, los últimos se quedan sin mirar."""
        return sorted(roles, key=lambda role: min(self._last.get(self._query(role, place)[2], "") for place in locations or ["España"]))

    def _hours(self, key: str) -> int:
        """Antigüedad máxima de las ofertas que se piden en esta consulta."""
        if key not in self._last:
            return config.JOBSPY_HOURS_OLD
        age = datetime.now(timezone.utc) - datetime.fromisoformat(self._last[key]) + self.MARGIN
        return min(config.JOBSPY_HOURS_OLD, math.ceil(age / timedelta(hours=1)))

    def _page(self, **kwargs: Any) -> Any:
        if self._search is None:
            from jobspy import scrape_jobs
            self._search = scrape_jobs
        if self._started:
            self._sleep(self.PAUSE)
        self._started = True
        return self._search(site_name=["linkedin"], distance=self.DISTANCE, verbose=0, **kwargs)

    def scrape_jobs(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        jobs: Dict[str, Dict[str, Any]] = {}
        for place in locations or ["España"]:
            query, location, key = self._query(search_query, place)
            if self._queries >= self.MAX_QUERIES:
                break
            self._queries += 1
            started, links = datetime.now(timezone.utc).isoformat(), set()
            read = 0
            while not self._stopped and read < self.MAX_JOBS:
                frame = self._page(search_term=query, location=location, results_wanted=self.MAX_JOBS - read, offset=read, hours_old=self._hours(key))
                read += len(frame)
                for row in frame.astype(object).where(frame.notna(), None).to_dict("records"):
                    links.add(row["job_url"])
                    jobs.setdefault(row["job_url"], {
                        "title": row["title"],
                        "company": row["company"] or "No especificada",
                        "location": row["location"] or location,
                        "link": row["job_url"],
                        "description": "",
                        "date_posted": str(row["date_posted"] or "Reciente"),
                        "source": "LinkedIn",
                    })
                error = frame.attrs.get("errors", {}).get("linkedin")
                if not error:
                    self.searched[key] = started, links
                    break
                if not self._wait("search"):
                    self._stopped = True
                    self.blocked["LinkedIn"] = block_reason(error)
        self.problem = "" if jobs or not self._last else "nada nuevo desde la última búsqueda"
        print(f"[LinkedIn] {len(jobs)} ofertas")
        return list(jobs.values())

    def read_offer(self, url: str) -> tuple[str, str]:
        """El texto de una oferta, vacío si LinkedIn no lo da, y si admite solicitudes (ver `classify`)."""
        try:
            response = self.client.get(url)
            while response.status_code == 429 and self._wait("text"):
                response = self.client.get(url)
            state = classify(response.status_code, str(response.url), response.text)
            if state == "closed":
                return "", state
            html = response.raise_for_status().text
        except httpx.HTTPError as exc:
            print(f"[LinkedIn] Oferta sin texto: {type(exc).__name__}")
            return "", "unknown"
        node = BeautifulSoup(html, "html.parser").select_one(".show-more-less-html__markup, .description__text")
        return (node.get_text("\n", strip=True)[:12000] if node else ""), state
