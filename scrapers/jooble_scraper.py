from typing import Any, Dict, List

import httpx

import config
from scrapers.base_scraper import BaseScraper


class JoobleScraper(BaseScraper):
    """Jooble, que reúne ofertas de muchos portales. Solo funciona con su clave gratuita: https://jooble.org/api/about"""

    portals = ["Jooble"]
    API_URL = "https://jooble.org/api"

    @staticmethod
    def available() -> bool:
        return bool(config.JOOBLE_API_KEY)

    def _fetch(self, query: str, location: str) -> List[Dict[str, Any]]:
        try:
            response = httpx.post(
                f"{self.API_URL}/{config.JOOBLE_API_KEY}",
                json={"keywords": query, "location": location, "page": 1},
                timeout=config.REQUEST_TIMEOUT,
            )
        except httpx.HTTPError as exc:
            self.problem = f"error de conexión: {type(exc).__name__}"
            return []
        if response.status_code != 200:
            # Sin la dirección en el mensaje: lleva la clave.
            self.problem = "clave no válida" if response.status_code in (401, 403) else f"error {response.status_code}"
            return []
        return response.json().get("jobs") or []

    def _format_api_job(self, job: dict) -> dict:
        """Convierte un job de la API de Jooble al formato estándar."""
        return {
            "title": job.get("title", "No especificado"),
            "company": job.get("company", "No especificada"),
            "location": job.get("location", ""),
            "link": job.get("link", ""),
            "description": job.get("snippet", job.get("title", "")),
            "date_posted": job.get("updated", "Reciente")[:10] if job.get("updated") else "Reciente",
            "source": "Jooble",
            "salary_raw": job.get("salary", ""),
        }

    def scrape_jobs(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        if not self.available():
            return []
        jobs = [
            self._format_api_job(job)
            for location in locations or ["España"]
            for job in self._fetch(search_query, config.get_location_for("jooble", location))[:config.MAX_JOBS_PER_SCRAPER]
            if job.get("link")
        ]
        print(f"[Jooble] {len(jobs)} ofertas para '{search_query}'")
        return jobs
