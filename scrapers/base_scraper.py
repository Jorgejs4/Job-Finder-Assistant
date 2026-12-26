from abc import ABC, abstractmethod
from typing import List, Dict, Any
import re
import httpx
import config


def block_reason(error: str) -> str:
    """El aviso de JobSpy, en palabras que se entiendan en «Búsquedas»."""
    code = re.search(r"\b[345]\d\d\b", error)
    if code and code.group() == "429":
        return "ha cortado por demasiadas consultas"
    if code:
        return f"no ha dejado consultar: error {code.group()}"
    return error.strip()[:200]


class BaseScraper(ABC):
    """
    Clase base para todos los scrapers de portales de empleo.
    Proporciona cabeceras comunes y utilidades de red.
    """
    # Portales que consulta y, si alguno falla, el motivo: el buscador avisa de los que no dan ofertas.
    portals: List[str] = []
    problem: str = ""
    # Portal -> motivo, si dejó de responder a mitad: se avisa aunque haya dado ofertas.
    blocked: Dict[str, str]

    def __init__(self):
        self.blocked = {}
        self.headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8",
            "Connection": "keep-alive"
        }
        self.client = httpx.Client(headers=self.headers, follow_redirects=True, timeout=config.REQUEST_TIMEOUT)

    @abstractmethod
    def scrape_jobs(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        """
        Debe ser implementado por cada scraper.
        Retorna una lista de diccionarios con la estructura:
        {
            "title": str,
            "company": str,
            "location": str,
            "link": str,
            "description": str,
            "date_posted": str,  # Formato YYYY-MM-DD o texto descriptivo
            "source": str        # InfoJobs, LinkedIn, etc.
        }
        """
        pass

    def get_html(self, url: str, params: dict = None) -> str:
        """Helper para realizar peticiones GET seguras."""
        try:
            response = self.client.get(url, params=params)
            response.raise_for_status()
            return response.text
        except Exception as e:
            print(f"Error cargando la URL {url}: {e}")
            self.problem = f"error de conexión: {type(e).__name__}"
            return ""
