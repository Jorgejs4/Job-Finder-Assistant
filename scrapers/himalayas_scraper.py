import time
from datetime import datetime, timezone
from typing import Any, Dict, List

import httpx

from scrapers.base_scraper import BaseScraper
from utils.offer_facts import hourly, yearly_euros

_PERIODS = {"annual": "yearly", "hourly": "hourly", "daily": "daily", "weekly": "weekly", "monthly": "monthly"}


class HimalayasScraper(BaseScraper):
    """Lee la API pública de Himalayas: teletrabajo que se puede hacer desde España, el país con el que trabaja el buscador.

    Casi todo es para gente con muchos años: si no te interesan, se piden solo los niveles bajos.
    """

    portals = ["Himalayas"]
    URL = "https://himalayas.app/jobs/api/search"
    MAX_PAGES = 2  # De 20 ofertas, por puesto.
    PAUSE = 1
    SENIOR_YEARS = 5

    def __init__(self, *, max_years: int | None = None):
        super().__init__()
        junior = max_years is not None and max_years < self.SENIOR_YEARS
        self._filters = {"country": "ES", **({"seniority": "Entry-level,Mid-level"} if junior else {})}

    def _format(self, item: Dict[str, Any]) -> Dict[str, Any]:
        pay = (item.get("minSalary"), item.get("maxSalary"), _PERIODS.get(item.get("salaryPeriod")), item.get("currency") or "USD")
        low, high = yearly_euros(*pay)
        published = item.get("pubDate")
        return {
            "title": item["title"],
            "company": item.get("companyName") or "No especificada",
            "location": "Remoto",
            "link": item["applicationLink"],
            "keep_link": True,
            "description": item.get("description") or item.get("excerpt") or "",
            "date_posted": datetime.fromtimestamp(int(published), timezone.utc).strftime("%Y-%m-%d") if published else "Reciente",
            "source": "Himalayas",
            "is_remote": True,
            "salary_raw": f"{low} - {high}" if low else "",
            "salary_min": low,
            "salary_max": high,
            "hourly_pay": hourly(*pay),
        }

    def scrape_jobs(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        jobs: Dict[str, Dict[str, Any]] = {}
        for number in range(1, self.MAX_PAGES + 1):
            if self.blocked:
                break
            try:
                time.sleep(self.PAUSE)
                data = self.client.get(self.URL, params={"q": search_query, "page": number, **self._filters}).raise_for_status().json()
                jobs.update((item["applicationLink"], self._format(item)) for item in data["jobs"])
                if number * 20 >= data["totalCount"]:
                    break
            except (httpx.HTTPError, ValueError, KeyError) as exc:
                self.problem = f"error de conexión: {type(exc).__name__}" if isinstance(exc, httpx.HTTPError) else "la API ha cambiado de formato"
                self.blocked["Himalayas"] = self.problem
        print(f"[Himalayas] {len(jobs)} ofertas")
        return list(jobs.values())
