"""Ajustes del buscador que no elige el usuario. Los secretos llegan por el entorno."""

import os

from dotenv import load_dotenv

load_dotenv()

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "")
# Varias claves separadas por comas: si una se queda sin cuota, sigue con otra.
GEMINI_API_KEYS = [key.strip() for key in os.getenv("GEMINI_API_KEYS", "").split(",") if key.strip()] or ([GEMINI_API_KEY] if GEMINI_API_KEY else [])
JOOBLE_API_KEY = os.getenv("JOOBLE_API_KEY", "")
# API oficial de InfoJobs: con las dos, se usa en vez de leer su web.
INFOJOBS_CLIENT_ID = os.getenv("INFOJOBS_CLIENT_ID", "")
INFOJOBS_CLIENT_SECRET = os.getenv("INFOJOBS_CLIENT_SECRET", "")

MAX_JOBS_PER_SCRAPER = int(os.getenv("MAX_JOBS_PER_SCRAPER", "250"))
REQUEST_TIMEOUT = int(os.getenv("REQUEST_TIMEOUT", "20"))
IMPERSONATE_BROWSER = os.getenv("IMPERSONATE_BROWSER", "chrome131")
GETONBRD_CATEGORY = os.getenv("GETONBRD_CATEGORY", "programming")
JOBSPY_SITES = os.getenv("JOBSPY_SITES", "indeed")
JOBSPY_HOURS_OLD = int(os.getenv("JOBSPY_HOURS_OLD", "720"))
JOBSPY_COUNTRY_INDEED = os.getenv("JOBSPY_COUNTRY_INDEED", "Spain")

# Cómo llama cada portal a los lugares más habituales.
LOCATION_MAP = {
    "sevilla": {"linkedin": "Sevilla, Andalucía, España", "indeed": "Sevilla, España"},
    "madrid": {"linkedin": "Madrid, España", "indeed": "Madrid, España"},
    "barcelona": {"linkedin": "Barcelona, Cataluña, España", "indeed": "Barcelona, España"},
    "valencia": {"linkedin": "Valencia, España", "indeed": "Valencia, España"},
    "remoto": {"linkedin": "Remote", "indeed": "Remoto", "jooble": "España"},
}

LOCATION_ALIASES = {
    "seville": "sevilla",
    "seville, spain": "sevilla",
    "sevilla, españa": "sevilla",
    "madrid, spain": "madrid",
    "madrid, españa": "madrid",
    "barcelona, spain": "barcelona",
    "barcelona, españa": "barcelona",
    "valencia, spain": "valencia",
    "valencia, españa": "valencia",
    "remote": "remoto",
    "remote, spain": "remoto",
}


def get_location_for(scraper_name: str, location_key: str) -> str:
    """El lugar, escrito como lo entiende ese portal."""
    key = location_key.lower().strip()
    key = LOCATION_ALIASES.get(key, key)
    return LOCATION_MAP.get(key, {}).get(scraper_name) or ("Remote" if key == "remoto" else key.title())
