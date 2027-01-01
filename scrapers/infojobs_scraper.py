import json
import re
import time
import unicodedata
from typing import Any, Dict, List

import config
from scrapers.base_scraper import BaseScraper
from utils.offer_facts import hourly


def _plain(text: str) -> str:
    """Minúsculas y sin tildes, para comparar nombres de sitios."""
    decomposed = unicodedata.normalize("NFD", text.lower().strip())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


class InfoJobsScraper(BaseScraper):
    """Lee el buscador público de InfoJobs, que incluye las ofertas en un JSON dentro de la página.

    Si caben en pocas páginas, lee de una vez todas las ofertas del lugar en el sector del primer puesto:
    son menos consultas que ir puesto por puesto. Si no caben, busca cada puesto.

    Va despacio porque InfoJobs pide una verificación a quien consulta muy seguido. Si la pide,
    no se intenta superar: se deja InfoJobs hasta la siguiente búsqueda.

    Con las claves de su API oficial se usa la API y no se lee la web. La lista de la API no trae el texto:
    `read_offer` lo lee aparte, solo de las ofertas que interesan.
    """

    portals = ["InfoJobs"]
    URL = "https://www.infojobs.net/jobsearch/search-results/list.xhtml"
    PAUSE = 20  # Segundos entre peticiones.
    MAX_PAGES = 2
    SECTOR_PAGES = 6  # Con más, el lugar es demasiado grande para leer el sector entero.
    API = "https://api.infojobs.net/api/7/offer"

    def __init__(self):
        super().__init__()
        keys = config.INFOJOBS_CLIENT_ID, config.INFOJOBS_CLIENT_SECRET
        self.api = keys if all(keys) else None
        self._filters: Dict[str, Dict[str, str]] = {}  # Lugar -> filtro de InfoJobs, según se van viendo.
        self._blocked = False
        self._sector = ""  # Categoría de InfoJobs con más ofertas del primer puesto.
        self._whole: Dict[str, bool] = {}  # Lugar -> si se ha leído su sector entero.

    def _get(self, params: Dict[str, Any]) -> str:
        time.sleep(self.PAUSE)
        return str(self.client.get(self.URL, params=params).raise_for_status().text)

    def _search(self, params: Dict[str, Any]) -> Dict[str, Any]:
        """Una página de resultados, o vacío si InfoJobs no la da."""
        if self._blocked:
            return {}
        try:
            html = self._get(params)
            match = re.search(r'window\.__INITIAL_PROPS__\s*=\s*JSON\.parse\(("(?:[^"\\]|\\.)*")\)', html)
            if match:
                data = json.loads(json.loads(match.group(1)))
                self._learn_filters(data.get("aggregation") or {})
                return data
            captcha = "captcha" in html.lower()
            self.problem = "pide una verificación" if captcha else "la página ha cambiado de formato"
        except Exception as exc:
            self.problem = f"error de conexión: {type(exc).__name__}"
        self._blocked = True
        self.blocked["InfoJobs"] = self.problem
        print(f"[InfoJobs] {self.problem}")
        return {}

    def _api_get(self, url: str, params: Dict[str, Any] | None = None) -> Any:
        return self.client.get(url, params=params, auth=self.api, headers={"User-Agent": "job-finder-assistant", "Accept": "application/json"})

    def _search_api(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        jobs: Dict[str, Dict[str, Any]] = {}
        for location in locations or ["España"]:
            place = _plain(config.LOCATION_ALIASES.get(location.lower().strip(), location))
            params: Dict[str, Any] = {"q": search_query, "maxResults": 50}
            if place in ("remoto", "remote"):
                params["q"] += " teletrabajo"  # La API no filtra por teletrabajo.
            elif place not in ("espana", "spain"):
                params["province"] = place.replace(" ", "-")
            for number in range(1, self.MAX_PAGES + 1):
                if self._blocked:
                    break
                try:
                    data = self._api_get(self.API, {**params, "page": number}).raise_for_status().json()
                except Exception as exc:
                    self._blocked = True
                    self.problem = self.blocked["InfoJobs"] = f"la API no responde: {type(exc).__name__}"
                    break
                for offer in data.get("offers") or []:
                    job = self._format_offer({
                        **offer,
                        "companyName": (offer.get("author") or {}).get("name"),
                        "publishedAt": offer.get("published"),
                        "description": "",
                        "teleworking": "",
                    }, location)
                    job["experience_hint"] = self._extract_experience_hint(offer.get("requirementMin") or "", job["title"])
                    if job["link"]:
                        jobs.setdefault(job["link"], job)
                if number >= data.get("totalPages", 0):
                    break
        print(f"[InfoJobs] {len(jobs)} ofertas para '{search_query}' (API)")
        return list(jobs.values())

    def read_offer(self, url: str) -> tuple[str, str]:
        """Texto de una oferta por la API, con su sueldo si lo enseña, y si sigue admitiendo solicitudes."""
        code = re.search(r"/of-i(\w+)", url)
        if not code:
            return "", "unknown"
        try:
            response = self._api_get(f"{self.API}/{code.group(1)}")
            if response.status_code == 404:
                return "", "closed"
            data = response.raise_for_status().json()
        except Exception as exc:
            print(f"[InfoJobs] Oferta sin texto: {type(exc).__name__}")
            return "", "unknown"
        pay = [data.get(name) or {} for name in ("minPay", "maxPay")]
        amounts = " - ".join(str(item["amountValue"]) for item in pay if item.get("amountValue"))
        period = pay[0].get("periodValue") or pay[1].get("periodValue") or ""
        parts = [data.get("description"), data.get("minRequirements"), f"Salario: {amounts} {period}".strip() if amounts else ""]
        return "\n".join(part for part in parts if part)[:12000], "open" if data.get("active") else "unknown"

    def _learn_filters(self, aggregation: Dict[str, Any]) -> None:
        """Cada página trae los números de provincia y de teletrabajo: así no hay que tenerlos escritos."""
        for item in aggregation.get("province") or []:
            for name in item["label"].split("/"):
                self._filters[_plain(name)] = {"provinceIds": item["value"]}
        for item in aggregation.get("teleworking") or []:
            if "teletrabajo" in _plain(item["label"]):
                self._filters["remoto"] = {"teleworkingIds": item["value"]}

        categories = aggregation.get("category") or []
        if categories and not self._sector:
            self._sector = max(categories, key=lambda item: item.get("count") or 0)["value"]

    def _read_sector(self, place: str, place_filter: Dict[str, str]) -> List[Dict[str, Any]]:
        """Las ofertas del sector en ese lugar, o ninguna si no caben en `SECTOR_PAGES`."""
        params = {"categoryIds": self._sector, **place_filter}
        data = self._search({**params, "page": 1})
        pages = (data.get("navigation") or {}).get("totalPages", 0)
        self._whole[place] = self._blocked or 0 < pages <= self.SECTOR_PAGES
        offers = list(data.get("offers") or [])
        if self._whole[place]:
            for number in range(2, pages + 1):
                offers += self._search({**params, "page": number}).get("offers") or []
        return offers

    def _extract_experience_hint(self, description: str, title: str) -> int:
        """Extrae años de experiencia del texto de la oferta usando regex."""
        text = f"{title} {description}".lower()

        # Patrones explícitos: "3 años de experiencia", "mínimo 5 años", etc.
        patterns_anios = [
            r'(\d+)\s*a[ñn]os?\s+de\s+experiencia',
            r'experiencia\s+(?:mínima?\s+)?(?:de\s+)?(\d+)\s*a[ñn]os?',
            r'mínimo\s+de?\s*(\d+)\s*a[ñn]os?',
            r'al menos\s+(\d+)\s*a[ñn]os?',
            r'(\d+)\s*years?\s+(?:of\s+)?experience',
            r'experiencia\s+de\s+(\d+)\s*a[ñn]os?',
            r'rango\s+de\s+(\d+)\s*a[ñn]os?\s*(?:de\s+experiencia)?',
        ]
        for pat in patterns_anios:
            m = re.search(pat, text)
            if m:
                val = int(m.group(1))
                if 0 < val <= 20:
                    return val

        # Meses: "18 meses de experiencia" → convertir a años
        patterns_meses = [
            r'(\d+)\s*meses?\s+de\s+experiencia',
            r'experiencia\s+(?:mínima?\s+)?(?:de\s+)?(\d+)\s*meses?',
            r'al menos\s+(\d+)\s*meses?',
            r'mínimo\s+de?\s*(\d+)\s*meses?',
        ]
        for pat in patterns_meses:
            m = re.search(pat, text)
            if m:
                months = int(m.group(1))
                if 0 < months <= 240:
                    return max(1, round(months / 12))

        # Rangos: "2-4 años", "entre 3 y 5 años"
        range_match = re.search(r'(\d+)\s*[-–a]\s*(\d+)\s*a[ñn]os', text)
        if range_match:
            low = int(range_match.group(1))
            high = int(range_match.group(2))
            if 0 < low <= 20 and 0 < high <= 20:
                return (low + high) // 2

        # Nivel senior/mid/junior sin número
        if re.search(r'\bsenior\b', text):
            return 5
        if re.search(r'\b(mid[- ]?level|intermedio|pleno)\b', text):
            return 3
        if re.search(r'\b(junior|trainee|práctic|becario)\b', text):
            return 0

        return 0

    def _format_offer(self, offer: dict, search_location: str) -> dict:
        """Convierte una oferta cruda de InfoJobs al formato estándar."""
        title = offer.get("title") or "Puesto no especificado"
        description = offer.get("description") or ""
        city = offer.get("city") or ""
        # El enlace trae datos de la búsqueda (página, orden) que cambiarían la identidad de la oferta.
        link = str(offer.get("link") or "").split("?", 1)[0]
        salary = offer.get("salary") or {}
        yearly = (salary.get("range") or {}) if salary.get("period") == "YEAR" else {}
        low, high = yearly.get("min"), yearly.get("max")
        rate = salary.get("range") or {}
        return {
            "title": title,
            "company": (offer.get("companyName") or "").strip() or "No especificada",
            "location": f"{city}, España" if city else search_location,
            "link": f"https:{link}" if link.startswith("//") else link,
            "description": description,
            "date_posted": (offer.get("publishedAt") or "")[:10] or "Reciente",
            "source": "InfoJobs",
            "salary_raw": " - ".join(str(value) for value in (low, high) if value),
            "salary_min": low,
            "salary_max": high,
            "hourly_pay": hourly(rate.get("min"), rate.get("max"), "hourly" if salary.get("period") == "HOUR" else "", "EUR"),
            "is_remote": "teletrabajo" in _plain(str(offer.get("teleworking") or "")),
            "experience_hint": self._extract_experience_hint(description, title),
        }

    def scrape_jobs(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        if self.api:
            return self._search_api(search_query, locations)
        jobs: Dict[str, Dict[str, Any]] = {}
        for location in locations or ["España"]:
            place = _plain(config.LOCATION_ALIASES.get(location.lower().strip(), location))
            place_filter: Dict[str, str] | None = {}
            if place not in ("espana", "spain"):
                if place not in self._filters:
                    self._search({"keyword": search_query})
                place_filter = self._filters.get(place)
            if place_filter is None:
                print(f"[InfoJobs] Sin ofertas de '{search_query}' en {location}")
                continue
            if place_filter and self._sector and place not in self._whole:
                for offer in self._read_sector(place, place_filter):
                    job = self._format_offer(offer, location)
                    if job["link"]:
                        jobs.setdefault(job["link"], job)
            if self._whole.get(place):
                continue
            for number in range(1, self.MAX_PAGES + 1):
                data = self._search({"keyword": search_query, **place_filter, "page": number})
                for offer in data.get("offers") or []:
                    job = self._format_offer(offer, location)
                    if job["link"]:
                        jobs.setdefault(job["link"], job)
                if number >= (data.get("navigation") or {}).get("totalPages", 0):
                    break
        print(f"[InfoJobs] {len(jobs)} ofertas para '{search_query}'")
        return list(jobs.values())
