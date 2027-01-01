"""Deja limpios los datos de una oferta. Lo que afirma el portal manda sobre lo que deduce la IA."""

from __future__ import annotations

import html
import re
from typing import Any

from bs4 import BeautifulSoup

REPEATED_REASON = "Repetida en otro portal"
SAME_TEXT = 0.9  # Parte de las palabras del texto más corto que comparten dos anuncios de la misma oferta.
MIN_WORDS = 30

_TAG = re.compile(r"</?(?:p|div|br|ul|ol|li|span|strong|b|em|i|u|a|h[1-6]|table|tr|td|section)\b[^<>]*>", re.IGNORECASE)
_BLOCK = re.compile(r"</?(?:p|div|br|ul|ol|h[1-6]|table|tr|section)\b[^<>]*>|</li\s*>", re.IGNORECASE)
# Nombres en inglés de lugares de España, como los escriben LinkedIn e Indeed.
_SPANISH = {
    "seville": "Sevilla", "saragossa": "Zaragoza", "cordova": "Córdoba", "corunna": "A Coruña", "majorca": "Mallorca", "biscay": "Bizkaia",
    "catalonia": "Cataluña", "andalusia": "Andalucía", "basque country": "País Vasco", "balearic islands": "Islas Baleares", "canary islands": "Canarias",
    "spain": "España",
}
# Comunidades autónomas según la ISO 3166-2, como las abrevia Indeed.
_REGIONS = {
    "AN": "Andalucía", "AR": "Aragón", "AS": "Asturias", "CB": "Cantabria", "CE": "Ceuta", "CL": "Castilla y León", "CM": "Castilla-La Mancha", "CN": "Canarias", "CT": "Cataluña",
    "EX": "Extremadura", "GA": "Galicia", "IB": "Islas Baleares", "MC": "Murcia", "MD": "Madrid", "ML": "Melilla", "NC": "Navarra", "PV": "País Vasco", "RI": "La Rioja", "VC": "Comunidad Valenciana",
}
_NUMBER = r"\d{1,3}(?:\.\d{3})+|\d+"
_PERIODS = {"hora": "hourly", "día": "daily", "mes": "monthly", "año": "yearly"}
PER_YEAR = {"hourly": 2080, "daily": 260, "weekly": 52, "monthly": 12, "yearly": 1}


def yearly_euros(low: Any, high: Any, interval: Any, currency: Any) -> tuple[int | None, int | None]:
    """Sueldo mínimo y máximo al año. En otra moneda o sin periodo no se puede comparar."""
    amounts = [value for value in (low, high) if isinstance(value, (int, float)) and value > 0]
    factor = PER_YEAR.get(interval)
    if not amounts or not factor or currency not in ("EUR", "", None):
        return None, None
    # Hay anuncios que dicen «al mes» con la cifra de todo el año: 18.000 € al mes serían 216.000 al año.
    if min(amounts) >= 10_000 and max(amounts) * factor > 150_000:
        factor = 1
    return round(min(amounts) * factor), round(max(amounts) * factor)


_MONEY = r"(?:€|\$|£|EUR(?:OS?)?|USD|CAD|GBP)"
_RATE = r"\d{1,3}(?:[.,]\d{1,2})?"
# «15–30 € por hora», «$80–$110 USD per hour», «42 € - 60 € Bruto/hora».
_HOURLY = re.compile(
    rf"(?<![\d.,])(?P<c1>{_MONEY})?\s?(?<![\d.,])(?P<low>{_RATE})\s?(?P<c2>{_MONEY})?(?:\s?(?:[-–—]|to|a|y|and)\s?(?P<c3>{_MONEY})?\s?(?P<high>{_RATE})\s?(?P<c4>{_MONEY})?)?"
    rf"\+?\s?(?P<c5>{_MONEY})?\s?(?:brut[oa]s?|net[oa]s?|gross|net)?\s?(?:(?:p?/|\b(?:por|per|an|a? ?la)\b)\s?|(?<=€))(?:h|hr|hora|hour)\b", re.IGNORECASE)
# Un plus o las horas extra no son el sueldo.
_NOT_PAY = re.compile(r"extra|plus\b|bonus|overtime|nocturn|festiv|guardia|on.call|dieta", re.IGNORECASE)
_CEILING = re.compile(r"(?:hasta|up ?to|m[áa]xim[oa])\W{0,4}$", re.IGNORECASE)
_SIGNS = {"USD": "$", "GBP": "£", "CAD": "CAD"}


def hourly(low: Any, high: Any, interval: Any, currency: Any) -> dict[str, Any] | None:
    """Lo que paga por hora, si el portal lo da así. `min` vacío es «hasta»."""
    amounts = [value for value in (low, high) if isinstance(value, (int, float)) and 3 <= value <= 500]
    if interval != "hourly" or not amounts:
        return None
    return {"min": min(amounts), "max": max(amounts), "currency": _SIGNS.get(currency, currency) if currency not in ("EUR", "", None) else "€"}


def hourly_in_text(text: str | None) -> dict[str, Any] | None:
    """El primer sueldo por hora que dice el texto."""
    for found in _HOURLY.finditer(text or ""):
        line = text[max(0, found.start() - 40):found.start()].rsplit("\n", 1)[-1]  # type: ignore[index]
        signs = [found[name].upper() for name in ("c5", "c4", "c2", "c3", "c1") if found[name]]
        if not signs or _NOT_PAY.search(line) or _NOT_PAY.match(text[found.end():].lstrip()):  # type: ignore[index]
            continue
        code = next((sign for sign in signs if sign in _SIGNS), signs[0])  # «$32 – $40 CAD» son dólares canadienses.
        low, high = (float(value.replace(",", ".")) if value else None for value in (found["low"], found["high"]))
        pay = hourly(low, high, "hourly", "EUR" if code.startswith(("€", "EUR")) else code)
        if pay:
            return {**pay, "min": None} if high is None and _CEILING.search(line) else pay
    return None


def hourly_pay(job: Any) -> dict[str, Any] | None:
    """Sueldo por hora de la oferta. Si el portal da un sueldo anual que no sale de esa cifra, manda el del portal."""
    given = (getattr(job, "raw_data", None) or {}).get("hourly_pay")
    if given:
        return given
    pay = hourly_in_text(clean_text(job.description)) or hourly_in_text(job.title)
    yearly = [value for value in (getattr(job, "salary_min", None), getattr(job, "salary_max", None)) if value]
    if pay and yearly and not any(abs(float(value) - (pay["min"] or pay["max"]) * PER_YEAR["hourly"]) <= 1 or abs(float(value) - pay["max"] * PER_YEAR["hourly"]) <= 1 for value in yearly):
        return None
    return pay


def clean_line(text: str | None) -> str:
    return " ".join(html.unescape(text or "").split())


def clean_company(name: str | None) -> str:
    """InfoJobs pega al nombre el de la sección donde publica: «NTT DATA ofertas de empleo profesionales»."""
    name = clean_line(name)
    return re.sub(r"\s+ofertas de (?:empleo|trabajo|profesionales)\b.*$", "", name, flags=re.IGNORECASE) or name


def clean_location(place: str | None) -> str | None:
    """«Seville, Andalusia, Spain» y «Sevilla, AN, ES» son «Sevilla, Andalucía, España»; «100% remoto (100% remoto)», «Remoto»."""
    place = clean_line(place)
    if re.fullmatch(r"(?:100 ?% )?(?:en )?remoto(?: \((?:100 ?% )?(?:en )?remoto\))?", place, re.IGNORECASE):
        return "Remoto"
    parts = place.split(", ")
    if parts[-1] in ("Spain", "España") or (parts[-1] == "ES" and len(parts) > 1):
        parts = [_SPANISH.get(part.casefold(), _REGIONS.get(part, part)) for part in parts[:-1]] + ["España"]
    return ", ".join(parts) or None


def clean_text(text: str | None) -> str | None:
    """Texto sin HTML ni marcas de formato, con sus líneas. Limpiarlo dos veces da lo mismo."""
    if not text:
        return None
    if _TAG.search(text):
        text = BeautifulSoup(_BLOCK.sub("\n", re.sub(r"<li\b[^<>]*>", "\n• ", text, flags=re.IGNORECASE)), "html.parser").get_text()
    text = html.unescape(text).replace("\xa0", " ").replace("\r", "")
    text = re.sub(r"\\([-`*_{}\[\]()#+.!&>|~])", r"\1", text)
    text = re.sub(r"(?m)^[ \t]*#{1,6}[ \t]+", "", text)
    text = re.sub(r"\*{2,}", "", text)
    text = re.sub(r"(?m)^[ \t]*[*•·][ \t]+", "• ", text)
    text = re.sub(r"[ \t]+", " ", text)
    return re.sub(r"\n{3,}", "\n\n", re.sub(r" ?\n ?", "\n", text)).strip() or None


def stated_mode(location: str | None, title: str | None, source: str = "", is_remote: Any = None) -> str:
    """Modalidad que dice el portal; vacía si no la dice. Misma regla que `jobMode` en `web/lib/jobs/types.ts`."""
    for text in (location or "", title or ""):
        if re.search(r"h[ií]brid|hybrid|semipresencial|\b\d{1,2} ?% ?(?:en )?(?:remot|teletrabaj)", text, re.IGNORECASE):
            return "Híbrido"
        if text == location and re.search(r"\bremot|teletrabaj|a distancia|home ?office|\bwfh\b|anywhere|worldwide", text, re.IGNORECASE):
            return "Remoto"  # En el título no basta: «Remote Sensing Engineer».
        if text == location and re.search(r"\bpresencial", text, re.IGNORECASE):
            return "Presencial"
    # JobSpy marca como remota cualquier oferta que mencione el teletrabajo.
    return "Remoto" if source == "Remotive" or (is_remote and not source.startswith("JobSpy")) else ""


def stated_years(text: str | None) -> int | None:
    """Años de la ficha del portal, que `read_offer` pone en las primeras líneas."""
    line = re.search(r"(?m)^Experiencia requerida: (.+)$", (text or "")[:200])
    if not line:
        return None
    if re.search(r"sin experiencia|menos de", line.group(1), re.IGNORECASE):
        return 0
    years = re.search(r"\d+", line.group(1))
    return min(int(years.group()), 20) if years else None


_YEARS = r"(?:años?|years?|yrs?|anos|ans|jahre)\b"
_ANY_YEARS = re.compile(
    rf"(?:\d|\b(?:uno?|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|one|two|three|four|five|six|seven|eight|nine|ten))"
    rf"\s*\+?\)?[\s-]*{_YEARS}|\b(?:experiencia|experience)\b[^\n\d]{{0,25}}\d|\b(?:senior|sr)\b", re.IGNORECASE)
_RANGE = re.compile(rf"(\d{{1,2}})\s*(?:{_YEARS})?\s*(?:-|–|—|\ba\b|\bto\b|\by\b|\band\b|\bo\b|\bor\b)\s*(\d{{1,2}})\s*\+?\s*{_YEARS}", re.IGNORECASE)


def checked_years(text: str, years: int | None) -> int | None:
    """Los años que deduce la IA: ninguno si la oferta no da cifra ni pide «senior», y el mínimo si da una horquilla."""
    if not years:
        return years  # 0 es «junior» o «sin experiencia».
    if not _ANY_YEARS.search(text):
        return None
    return next((int(low) for low, high in _RANGE.findall(text) if int(low) < years <= int(high)), years)


def stated_salary(text: str | None) -> tuple[int, int] | None:
    line = re.search(r"(?m)^Salario: (.+)$", (text or "")[:200])
    period = re.search(r"€.*/\s*(hora|día|mes|año)", line.group(1), re.IGNORECASE) if line else None
    if not line or not period:
        return None
    amounts = [int(value.replace(".", "")) for value in re.findall(_NUMBER, line.group(1))]
    low, high = yearly_euros(min(amounts), max(amounts), _PERIODS[period.group(1).lower()], "EUR")
    return (low, high) if low and high else None


def with_facts(job: Any, analysis: dict[str, Any]) -> dict[str, Any]:
    """El análisis de la IA, corregido con lo que afirma el portal."""
    facts: dict[str, Any] = {}
    mode = stated_mode(job.location, job.title, job.source, getattr(job, "is_remote", None))
    if mode:
        facts["work_mode"] = mode
    years = stated_years(job.description)
    if years is not None:
        facts["required_experience"] = years
    elif analysis.get("required_experience"):
        facts["required_experience"] = checked_years(f"{job.title}\n{job.description or ''}", analysis["required_experience"])
    low, high = getattr(job, "salary_min", None), getattr(job, "salary_max", None)
    if low:
        facts.update(estimated_salary=round((low + max(high or low, low)) / 2), salary_is_estimate=False)
    pay = hourly_pay(job)
    if pay:
        facts["hourly_pay"] = pay
    return {**{key: value for key, value in analysis.items() if key != "hourly_pay"}, **facts}


def _key(job: Any) -> tuple[str, str]:
    return tuple(re.sub(r"[\W_]+", "", (value or "").casefold()) for value in (job.company, job.title))  # type: ignore[return-value]


def repeated(jobs: list[Any]) -> list[Any]:
    """De una lista en orden de preferencia, las que repiten otra anterior: misma empresa, mismo puesto y mismo texto."""
    kept: dict[tuple[str, str], list[set[str]]] = {}
    copies = []
    for job in jobs:
        words = {word for word in re.findall(r"\w+", (job.description or "").casefold()) if len(word) > 3}
        others = kept.setdefault(_key(job), [])
        if any(min(len(words), len(other)) >= MIN_WORDS and len(words & other) / min(len(words), len(other)) >= SAME_TEXT for other in others):
            copies.append(job)
        else:
            others.append(words)
    return copies
