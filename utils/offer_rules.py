"""Reglas compartidas sobre qué ofertas interesan. La web aplica las mismas en `web/lib/jobs`."""

from __future__ import annotations

import re
import unicodedata


def _bare(text: str) -> str:
    return "".join(char for char in unicodedata.normalize("NFD", text.lower()) if not unicodedata.combining(char))


OFF_PROFILE_REASON = "De otro sector"
ELSEWHERE_REASON = "Solo para otra zona"
AREA_REASON = "Fuera de tu zona"

REMOTE = re.compile(r"\bremot|teletrabaj|a distancia|worldwide|anywhere", re.IGNORECASE)
_NOT_REMOTE = re.compile(r"h[ií]brid|hybrid|semipresencial|\b\d{1,2} ?% (?:en )?remot", re.IGNORECASE)

# En la descripción solo cuentan frases que hablan del puesto: «cliente remoto» no dice nada.
_REMOTE_JOB = re.compile(r"100 ?% (?:en )?remot|fully[ -]remote|position is remote|puesto remoto|modalidad remota|totalmente (?:en )?remoto|100 ?% teletrabajo", re.IGNORECASE)


def is_remote_job(title: str, location: str | None, description: str | None) -> bool:
    """La ubicación y el título mandan; el texto solo decide si no dicen que es híbrido."""
    if is_remote(location) or is_remote(title):
        return True
    return not _NOT_REMOTE.search(f"{title} {location or ''}") and bool(_REMOTE_JOB.search(description or ""))


def is_remote(text: str | None) -> bool:
    """Si una ubicación o un título dicen que el trabajo es a distancia del todo."""
    return bool(REMOTE.search(text or "")) and not _NOT_REMOTE.search(text or "")

_YEARS = r"(\d{1,2})\s*(?:\+|[-–]\s*\d{1,2}|(?:a|to|o)\s+\d{1,2})?\s*\+?\s*(?:a[ñn]os?|years?|yrs?)"
# Solo cuenta lo que se exige: «empresa con 20 años de experiencia» no dice nada del puesto.
_REQUIRED = [
    re.compile(rf"(?:m[ií]nim[oa]s?(?:\s+de)?|al menos|como m[ií]nimo|at least|minimum(?:\s+of)?)\s*:?\s*{_YEARS}"),
    re.compile(rf"experiencia\s+(?:m[ií]nima|requerida)\s*(?:de\s+)?:?\s*{_YEARS}"),
    re.compile(r"(\d{1,2})\s*\+\s*(?:years?|yrs?|a[ñn]os?)"),
]
_SENIOR = re.compile(r"\b(?:senior|sénior|sr)\b")
_JUNIOR = re.compile(r"\b(?:junior|júnior|jr|trainee|becari[oa]|pr[áa]cticas|intern|internship)\b")


def required_years(title: str, description: str | None) -> int | None:
    """Años que exige la oferta, o None si no lo dice con claridad."""
    text = f"{title} {description or ''}".lower()
    found = [int(match.group(1)) for pattern in _REQUIRED for match in pattern.finditer(text)]
    found = [years for years in found if 0 < years <= 15]
    if found:
        # Con cifras distintas no se adivina: lo decidirá el análisis.
        return found[0] if len(set(found)) == 1 else None
    name = title.lower()
    senior, junior = bool(_SENIOR.search(name)), bool(_JUNIOR.search(name))
    if senior == junior:
        return None
    return 5 if senior else 0


# Las capitales de provincia: LinkedIn publica con la ciudad de la empresa ofertas que dicen otra en el título.
_CAPITALS = {
    _bare(name): name for name in (
        "A Coruña", "Albacete", "Alicante", "Almería", "Ávila", "Badajoz", "Barcelona", "Bilbao", "Burgos", "Cáceres", "Cádiz", "Castellón", "Ceuta", "Ciudad Real", "Córdoba", "Cuenca",
        "Girona", "Granada", "Guadalajara", "Huelva", "Huesca", "Jaén", "Las Palmas", "León", "Lleida", "Logroño", "Lugo", "Madrid", "Málaga", "Melilla", "Murcia", "Ourense", "Oviedo",
        "Palencia", "Palma de Mallorca", "Pamplona", "Pontevedra", "Salamanca", "San Sebastián", "Santa Cruz de Tenerife", "Santander", "Segovia", "Sevilla", "Soria", "Tarragona",
        "Teruel", "Toledo", "Valencia", "Valladolid", "Vitoria", "Zamora", "Zaragoza",
    )
}


def workplace(title: str, location: str | None, wanted: list[str]) -> str:
    """Dónde se trabaja: lo que dice el título, si nombra una capital y ninguno de tus lugares; si no, la ubicación."""
    name = _bare(title)
    named = [city for bare, city in _CAPITALS.items() if re.search(rf"\b{bare}\b", name)]
    if named and not any(re.search(rf"\b{re.escape(_bare(place))}\b", name) for place in wanted):
        return f"{named[0]}, España"
    return location or ""


def outside_experience(years: int | None, minimum: int | None, maximum: int | None) -> bool:
    """Lo que no se sabe nunca queda fuera."""
    if years is None or years < 0:
        return False
    return (minimum is not None and years < minimum) or (maximum is not None and years > maximum)
