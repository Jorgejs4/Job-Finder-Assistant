import time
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
    la siguiente búsqueda. La lista no trae el texto de cada oferta: `read_offer` lo lee aparte,
    para pedir solo el de las que interesan.
    """

    portals = ["LinkedIn"]
    PAUSE = 15  # Segundos entre búsquedas; entre páginas ya espera JobSpy.
    COOLDOWN = 90  # Segundos de espera tras un corte.
    MAX_WAITS = 4  # Esperas al buscar y, aparte, al leer textos.
    MAX_JOBS = 20  # Por puesto y lugar.
    DISTANCE = 25  # Millas, lo mismo que usa la web de LinkedIn.

    def __init__(self, *, search: Callable[..., Any] | None = None, sleep: Callable[[float], None] = time.sleep):
        super().__init__()
        self._search, self._sleep = search, sleep
        self._started = self._stopped = False
        self._waits = {"search": self.MAX_WAITS, "text": self.MAX_WAITS}

    def _wait(self, task: str) -> bool:
        """Espera a que LinkedIn vuelva a responder. Falso si ya no quedan esperas."""
        if not self._waits[task]:
            return False
        self._waits[task] -= 1
        self._sleep(self.COOLDOWN)
        return True

    def _page(self, **kwargs: Any) -> Any:
        if self._search is None:
            from jobspy import scrape_jobs
            self._search = scrape_jobs
        if self._started:
            self._sleep(self.PAUSE)
        self._started = True
        return self._search(site_name=["linkedin"], distance=self.DISTANCE, hours_old=config.JOBSPY_HOURS_OLD, verbose=0, **kwargs)

    def scrape_jobs(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        jobs: Dict[str, Dict[str, Any]] = {}
        for place in locations or ["España"]:
            remote = place.strip().lower() in {"remoto", "remote"}
            # JobSpy no sabe filtrar LinkedIn por teletrabajo: se pide en el texto y dentro de España.
            query = f"{search_query} remoto" if remote else search_query
            location = "España" if remote else config.get_location_for("linkedin", place)
            read = 0
            while not self._stopped and read < self.MAX_JOBS:
                frame = self._page(search_term=query, location=location, results_wanted=self.MAX_JOBS - read, offset=read)
                read += len(frame)
                for row in frame.astype(object).where(frame.notna(), None).to_dict("records"):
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
                    break
                if not self._wait("search"):
                    self._stopped = True
                    self.blocked["LinkedIn"] = block_reason(error)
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
