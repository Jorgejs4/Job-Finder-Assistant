import json
import unicodedata
from datetime import datetime, timezone
from typing import Any, Dict, List

import httpx
from bs4 import BeautifulSoup

import config
from scrapers.base_scraper import BaseScraper

# Zonas desde las que se puede aceptar un teletrabajo limitado: el buscador entero trabaja con España.
HOME = ("espana", "spain", "europa", "europe")
TEXTS = ("projects", "functions", "description", "desirable", "benefits")


def _plain(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text.lower())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


class GetOnBoardScraper(BaseScraper):
    """Lee la API pública de GetOnBoard, que da cada oferta con su texto, su empresa y su lugar.

    Entrega la categoría entera, sin buscar por puesto ni por lugar: se lee una vez y las ofertas que
    no se pueden aceptar desde los lugares elegidos salen marcadas con `elsewhere`.
    """

    portals = ["GetOnBoard"]
    URL = f"https://www.getonbrd.com/api/v0/categories/{config.GETONBRD_CATEGORY}/jobs"
    EXPAND = json.dumps(["company", "location_cities", "location_regions", "location_tenants"])
    MAX_PAGES = 10

    def __init__(self):
        super().__init__()
        self._read = False

    def _page(self, number: int) -> Dict[str, Any]:
        response = self.client.get(self.URL, params={"per_page": 100, "page": number, "expand": self.EXPAND})
        return response.raise_for_status().json()

    def _format(self, item: Dict[str, Any], places: List[str]) -> Dict[str, Any]:
        data = item["attributes"]
        names = lambda key: [row["attributes"]["name"] for row in (data.get(key) or {}).get("data") or [] if row.get("attributes")]
        remote = bool(data.get("remote"))
        zones = names("location_regions") + names("location_tenants") + list(data.get("countries") or [])
        cities, zones = names("location_cities"), [zone for zone in zones if _plain(zone) not in ("remote", "remoto")]
        area = ", ".join(dict.fromkeys(zones))
        # «fully_remote» se puede hacer desde cualquier país; «remote_local», solo desde los suyos.
        anywhere = remote and (data.get("remote_modality") == "fully_remote" or not zones)
        spots = _plain(" ".join(cities + zones))
        wanted = [*places, *HOME] if remote else places
        head = "Remoto" if remote else ", ".join(cities)
        company = ((data.get("company") or {}).get("data") or {}).get("attributes") or {}
        published = data.get("published_at")
        return {
            "title": data["title"],
            "company": company.get("name") or "No especificada",
            "location": f"{head} ({area})" if head and area else head or area or "Sin indicar",
            "link": item["links"]["public_url"],
            "description": "\n\n".join(
                BeautifulSoup(data[key], "html.parser").get_text("\n", strip=True) for key in TEXTS if data.get(key)
            )[:12000],
            "date_posted": datetime.fromtimestamp(published, timezone.utc).strftime("%Y-%m-%d") if published else "Reciente",
            "source": "GetOnBoard",
            "is_remote": remote,
            "elsewhere": not anywhere and not any(place in spots for place in wanted),
        }

    def scrape_jobs(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        if self._read:
            return []
        self._read = True
        places = [_plain(config.LOCATION_ALIASES.get(place.lower().strip(), place).strip()) for place in locations or ["España"]]
        jobs: List[Dict[str, Any]] = []
        number = total = 1
        try:
            while number <= min(total, self.MAX_PAGES):
                page = self._page(number)
                jobs += [self._format(item, places) for item in page["data"]]
                total = page["meta"]["total_pages"]
                number += 1
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            self.problem = f"error de conexión: {type(exc).__name__}" if isinstance(exc, httpx.HTTPError) else "la API ha cambiado de formato"
            self.blocked["GetOnBoard"] = self.problem
        print(f"[GetOnBoard] {len(jobs)} ofertas")
        return jobs
