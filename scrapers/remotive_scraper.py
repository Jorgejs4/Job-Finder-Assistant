import re
from typing import Any, Dict, List

import httpx

from scrapers.base_scraper import BaseScraper

# El buscador entero trabaja con España: vale lo que se pueda hacer desde aquí.
_OPEN = re.compile(r"worldwide|anywhere|global|europe|\bemea\b|\beu\b|spain", re.IGNORECASE)


class RemotiveScraper(BaseScraper):
    """Lee la API pública de Remotive, que solo tiene teletrabajo y muy pocas ofertas.

    Pide no consultarla más de cuatro veces al día: se lee entera una vez por búsqueda. Las que no se
    pueden aceptar desde España salen marcadas con `elsewhere`; las de otro sector las quita el buscador.
    """

    portals = ["Remotive"]
    URL = "https://remotive.com/api/remote-jobs"

    def __init__(self):
        super().__init__()
        self._read = False

    def _format(self, item: Dict[str, Any]) -> Dict[str, Any]:
        zone = (item.get("candidate_required_location") or "Worldwide").strip()
        return {
            "title": item["title"],
            "company": item.get("company_name") or "No especificada",
            "location": "Remoto" if re.fullmatch(r"worldwide|anywhere", zone, re.IGNORECASE) else f"Remoto ({zone})",
            "link": item["url"],
            "description": item.get("description") or "",
            "date_posted": (item.get("publication_date") or "")[:10] or "Reciente",
            "source": "Remotive",
            "is_remote": True,
            "elsewhere": not _OPEN.search(zone),
        }

    def scrape_jobs(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        if self._read:
            return []
        self._read = True
        jobs: List[Dict[str, Any]] = []
        try:
            jobs = [self._format(item) for item in self.client.get(self.URL).raise_for_status().json()["jobs"]]
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            self.problem = f"error de conexión: {type(exc).__name__}" if isinstance(exc, httpx.HTTPError) else "la API ha cambiado de formato"
            self.blocked["Remotive"] = self.problem
        print(f"[Remotive] {len(jobs)} ofertas")
        return jobs
