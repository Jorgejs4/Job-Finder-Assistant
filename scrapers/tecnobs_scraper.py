import math
import re
import time
import unicodedata
from typing import List, Dict, Any

import httpx
from bs4 import BeautifulSoup
from scrapers.base_scraper import BaseScraper
import config
from worker.availability import classify


def _plain(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text.lower().strip())
    return "".join(char for char in decomposed if not unicodedata.combining(char))


class TecnoJobsScraper(BaseScraper):
    """
    Scraper de Tecnoempleo.com — portal IT/tech líder en España.

    Si caben en pocas páginas, lee de una vez todas las ofertas de la provincia, que incluyen las que se hacen
    en remoto desde ella: puesto por puesto se quedaba sin ver cuatro de cada cinco. Si no caben, busca cada puesto.
    La lista solo trae un resumen de cada oferta: `read_offer` lee el texto en su página.
    """
    portals = ["TecnoEmpleo"]

    URL = "https://www.tecnoempleo.com/ofertas-trabajo/"
    PAGE = 30  # Ofertas por página.
    WHOLE_PAGES = 15  # Con más, el lugar es demasiado grande para leerlo entero.
    ROLE_PAGES = 3
    PAUSE = 1

    def __init__(self):
        super().__init__()
        self._provinces: Dict[str, str] = {}  # Provincia -> su número, según su propio buscador.
        self._whole: Dict[str, bool] = {}  # Lugar -> si se ha leído entero.

    def _fetch(self, url: str, params: dict = None) -> str:
        try:
            from curl_cffi import requests as cffi_requests
            resp = cffi_requests.get(url, params=params, impersonate=config.IMPERSONATE_BROWSER, timeout=config.REQUEST_TIMEOUT)
            if resp.status_code == 200:
                return resp.text
            print(f"[TecnoEmpleo] curl_cffi status {resp.status_code}")
        except ImportError:
            print("[TecnoEmpleo] curl_cffi no disponible")
        except Exception as e:
            print(f"[TecnoEmpleo] Error curl_cffi: {e}")
        return ""

    def _page(self, params: Dict[str, str], number: int) -> tuple[List[Dict[str, Any]], int]:
        """Ofertas de una página y cuántas hay en total."""
        if self.blocked:
            return [], 0
        time.sleep(self.PAUSE)
        params = {**params, **({"pagina": str(number)} if number > 1 else {})}
        html = self._fetch(self.URL, params) or self.get_html(self.URL, params)
        if not html:
            self.problem = self.problem or "no ha respondido"
            self.blocked["TecnoEmpleo"] = self.problem
            return [], 0
        soup = BeautifulSoup(html, "html.parser")
        if not self._provinces:
            self._provinces = {_plain(item.get_text()): item["value"] for item in soup.select('select[name="pr"] option[value]') if item["value"]}
        head = soup.find("h1")
        count = re.match(r"\s*([\d.]+)", head.get_text()) if head else None
        return self._offers(soup), int(count.group(1).replace(".", "")) if count else 0

    def _read(self, params: Dict[str, str], most: int, *, only_whole: bool = False) -> tuple[List[Dict[str, Any]], bool]:
        """Hasta `most` páginas y si con ellas se ha leído todo. Con `only_whole`, nada si no caben."""
        jobs, total = self._page(params, 1)
        pages = math.ceil(total / self.PAGE)
        if only_whole and pages > most:
            return [], False
        for number in range(2, min(pages, most) + 1):
            jobs += self._page(params, number)[0]
        return jobs, not self.blocked and 0 < pages <= most

    def scrape_jobs(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        jobs: Dict[str, Dict[str, Any]] = {}
        for location in locations or ["España"]:
            place = _plain(config.LOCATION_ALIASES.get(location.lower().strip(), location))
            if self._whole.get(place):
                continue
            if place != "remoto" and not self._provinces:
                self._page({"te": search_query}, 1)  # Trae la lista de provincias.
            code = self._provinces.get(place)
            where = {"en_remoto": ",1,"} if place == "remoto" else {"pr": f",{code},"} if code else {}
            found: List[Dict[str, Any]] = []
            if where and place not in self._whole:
                found, self._whole[place] = self._read(where, self.WHOLE_PAGES, only_whole=True)
            if not self._whole.get(place):
                found += self._read({"te": search_query, **where}, self.ROLE_PAGES)[0]
            for job in found:
                jobs.setdefault(job["link"], job)
        print(f"[TecnoEmpleo] {len(jobs)} ofertas encontradas.")
        return list(jobs.values())

    def _offers(self, soup: BeautifulSoup) -> List[Dict[str, Any]]:
        jobs = []

        # TecnoEmpleo usa cards con enlaces a /{empresa}/{tecnologias}/rf-{id}
        links = soup.find_all("a", href=re.compile(r"/rf-[a-f0-9]+"))
        seen = set()

        for link in links:
            try:
                href = link.get("href", "")
                if href.startswith("/"):
                    href = "https://www.tecnoempleo.com" + href
                if href in seen:
                    continue
                seen.add(href)

                title = link.get_text(strip=True)
                if not title or len(title) < 3:
                    continue

                parent = link.find_parent("div") or link.find_parent("li")

                # Empresa: selector actual a.text-primary.link-muted
                company = ""
                if parent:
                    company_tag = parent.select_one("a.text-primary.link-muted") or parent.select_one("a[href*='-trabajo']")
                    if company_tag:
                        company = company_tag.get_text(strip=True)

                # Ubicación: div col-lg-3 (desktop) o span d-block (mobile)
                location = ""
                if parent:
                    loc_tag = (parent.select_one("div.text-gray-700") or
                               parent.select_one("div.col-lg-3") or
                               parent.select_one("span.d-block.d-lg-none"))
                    if loc_tag:
                        loc_text = loc_tag.get_text(" ", strip=True)
                        # Extraer ciudad: buscar <b> dentro del tag
                        b_tag = loc_tag.find("b")
                        if b_tag:
                            city = b_tag.get_text(strip=True)
                            # Buscar modalidad (Presencial/Remoto/Híbrido)
                            mode = ""
                            for m in ["100% remoto", "Remoto", "Híbrido", "Presencial"]:
                                if m.lower() in loc_text.lower():
                                    mode = m
                                    break
                            location = f"{city} ({mode})" if mode else city
                        elif loc_text:
                            # Fallback: usar el texto directamente
                            location = loc_text.split("\n")[0].strip()

                if not location:
                    location = "España"

                jobs.append({
                    "title": title,
                    "company": company or "No especificada",
                    "location": location,
                    "link": href,
                    "description": "",
                    "date_posted": "Reciente",
                    "source": "TecnoEmpleo"
                })
            except Exception:
                continue

        return jobs

    def read_offer(self, url: str) -> tuple[str, str]:
        """El texto de una oferta, con los años y el sueldo de su ficha en las primeras líneas, y si admite solicitudes."""
        try:
            response = self.client.get(url)
        except httpx.HTTPError as exc:
            print(f"[TecnoEmpleo] Oferta sin texto: {type(exc).__name__}")
            return "", "unknown"
        state = classify(response.status_code, str(response.url), response.text)
        soup = BeautifulSoup(response.text, "html.parser")
        node = soup.select_one('[itemprop="description"]')
        if state == "closed" or response.status_code != 200 or not node:
            return "", state
        facts = [" ".join(item.get_text(" ", strip=True).split()) for item in soup.select("li.list-item")]
        head = ""
        for name, label in (("Experiencia", "Experiencia requerida"), ("Salario", "Salario")):
            value = next((text.removesuffix(name).strip() for text in facts if text.endswith(f" {name}")), "")
            head += f"{label}: {value}\n" if value else ""
        return (head + node.get_text("\n", strip=True))[:12000], state
