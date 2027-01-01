"""Ofertas de las webs de empleo de las propias empresas, por las API públicas de sus gestores.

Las empresas salen de tus ofertas guardadas: no hay lista a mano. Recruitee queda fuera porque pide clave.
"""
import html
import re
import unicodedata
import zlib
from typing import Any, Dict, Iterable, List

import httpx

from scrapers.base_scraper import BaseScraper

SOURCE = "Web de la empresa"
_SPAIN = re.compile(r"spain|españa", re.IGNORECASE)
_REMOTE_OPEN = re.compile(r"worldwide|anywhere|global|europe|\bemea\b|\beu\b", re.IGNORECASE)
# Forma jurídica al final del nombre: no forma parte del identificador.
_LEGAL = re.compile(r"[\s,]+(s\.?l\.?u?\.?|s\.?a\.?u?\.?|inc\.?|ltd\.?|llc|gmbh)$", re.IGNORECASE)
_UNKNOWN = "no especificada"


def slugs(company: str) -> List[str]:
    """Identificadores probables de una empresa: «Telefónica Tech» → telefonicatech y telefonica-tech."""
    name = _LEGAL.sub("", company.strip())
    if name.lower() == _UNKNOWN:
        return []
    words = re.findall(r"[a-z0-9]+", unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode().lower())
    # shortcut: un nombre muy corto o igual al de otra empresa puede dar la web de otra; se exigen 4 letras.
    if len("".join(words)) < 4:
        return []
    return list(dict.fromkeys(["".join(words), "-".join(words)]))


def companies_due(saved: Iterable[tuple[str, str]], day: int) -> List[str]:
    """Las que ya dieron ofertas aquí, siempre; el resto, una séptima parte cada día."""
    return sorted({
        name for name, source in saved
        if name and (source == SOURCE or zlib.crc32(name.encode()) % 7 == day % 7)
    })


class CompanyScraper(BaseScraper):
    portals = [SOURCE]

    def __init__(self, companies: List[str] = ()):
        super().__init__()
        self.companies = list(companies)
        self._read = False

    def _get(self, url: str, **params: Any) -> Any:
        """None si la empresa no usa ese gestor."""
        response = self.client.get(url, params=params)
        if response.status_code == 404:
            return None
        return response.raise_for_status().json()

    def _greenhouse(self, slug: str, places: re.Pattern):
        data = self._get(f"https://boards-api.greenhouse.io/v1/boards/{slug}/jobs", content="true") or {}
        for item in data.get("jobs", []):
            zone = (item.get("location") or {}).get("name") or ""
            if places.search(zone):
                yield item["title"], zone, item["absolute_url"], html.unescape(item.get("content") or ""), item.get("updated_at"), False

    def _lever(self, slug: str, places: re.Pattern):
        for item in self._get(f"https://api.lever.co/v0/postings/{slug}", mode="json") or []:
            zone = (item.get("categories") or {}).get("location") or ""
            remote = item.get("workplaceType") == "remote"
            if item.get("country") == "ES" or places.search(zone) or (remote and _REMOTE_OPEN.search(zone)):
                yield item["text"], zone, item["hostedUrl"], item.get("descriptionPlain") or "", None, remote

    def _ashby(self, slug: str, places: re.Pattern):
        data = self._get(f"https://api.ashbyhq.com/posting-api/job-board/{slug}") or {}
        for item in data.get("jobs", []):
            zone = item.get("location") or ""
            country = ((item.get("address") or {}).get("postalAddress") or {}).get("addressCountry") or ""
            remote = bool(item.get("isRemote"))
            if places.search(f"{zone} {country}") or (remote and _REMOTE_OPEN.search(zone)):
                yield item["title"], zone, item["jobUrl"], item.get("descriptionPlain") or "", item.get("publishedAt"), remote

    def _smartrecruiters(self, slug: str, places: re.Pattern):
        url = f"https://api.smartrecruiters.com/v1/companies/{slug}/postings"
        for item in (self._get(url, country="es", limit=50) or {}).get("content", []):
            detail = self._get(f"{url}/{item['id']}")
            if not detail or not detail.get("applyUrl"):
                continue
            where = item.get("location") or {}
            sections = ((detail.get("jobAd") or {}).get("sections") or {}).values()
            text = "\n".join(section.get("text") or "" for section in sections)
            yield item["name"], where.get("city") or "España", detail["applyUrl"], text, item.get("releasedDate"), bool(where.get("remote"))

    def scrape_jobs(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        if self._read:
            return []
        self._read = True
        places = re.compile("|".join([_SPAIN.pattern, *(re.escape(place) for place in locations if place.strip())]), re.IGNORECASE)
        jobs: Dict[str, Dict[str, Any]] = {}
        try:
            for company in self.companies:
                for board in (self._greenhouse, self._lever, self._ashby, self._smartrecruiters):
                    for slug in slugs(company):
                        for title, zone, link, text, date, remote in board(slug, places):
                            jobs[link] = {
                                "title": title, "company": company, "location": zone or "Remoto", "link": link,
                                "description": text, "date_posted": (date or "")[:10] or "Reciente",
                                "source": SOURCE, "is_remote": remote,
                            }
        except (httpx.HTTPError, ValueError, KeyError) as exc:
            # Un corte o un formato distinto: se deja de preguntar y queda apuntado.
            self.problem = f"error de conexión: {type(exc).__name__}" if isinstance(exc, httpx.HTTPError) else "la API ha cambiado de formato"
            self.blocked[SOURCE] = self.problem
        print(f"[{SOURCE}] {len(jobs)} ofertas de {len(self.companies)} empresas")
        return list(jobs.values())
