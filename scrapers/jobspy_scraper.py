"""Adapter for the JobSpy multi-board scraper library."""

from typing import Any, Dict, List

from scrapers.base_scraper import BaseScraper, block_reason
import config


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


class JobSpyScraper(BaseScraper):
    """Scrapes extra job boards and converts them to the app's common schema."""

    def __init__(self, *, sites: List[str] | None = None, max_jobs: int | None = None):
        super().__init__()
        self.sites = sites or [s.strip() for s in config.JOBSPY_SITES.split(",") if s.strip()]
        self.portals = [f"JobSpy/{site}" for site in self.sites]
        self.max_jobs = max_jobs

    def scrape_jobs(self, search_query: str, locations: List[str]) -> List[Dict[str, Any]]:
        try:
            from jobspy import scrape_jobs
        except ImportError as exc:
            raise RuntimeError(
                "JobSpy no está instalado. Ejecuta: pip install python-jobspy"
            ) from exc

        sites = self.sites
        search_locations = locations or ["Spain"]
        jobs: List[Dict[str, Any]] = []

        for location in search_locations:
            # JobSpy accepts a single location per call. Remote is represented by
            # the search flag; Spain keeps results useful for local/hybrid roles.
            is_remote = location.lower() in {"remoto", "remote"}
            # Use the same country-aware location mapping as the legacy scrapers
            # (e.g. ``sevilla`` -> ``Sevilla, España`` for Indeed).
            location_value = "Spain" if is_remote else config.get_location_for("indeed", location)
            # JobSpy expects English country/city names for Glassdoor.
            location_value = location_value.replace("España", "Spain")
            location_value = location_value.replace("Sevilla", "Seville")

            # ZipRecruiter only supports US/Canada; avoid predictable 403s for
            # Spanish searches while retaining its configured source in logs.
            location_sites = [
                site for site in sites
                if site != "zip_recruiter" or location_value.lower().endswith(("usa", "canada", "ca"))
            ]
            kwargs = {
                "site_name": location_sites,
                "search_term": search_query,
                "location": location_value,
                "results_wanted": self.max_jobs or config.MAX_JOBS_PER_SCRAPER,
                # Indeed does not allow hours_old together with is_remote.
                "hours_old": None if is_remote else config.JOBSPY_HOURS_OLD,
                "country_indeed": config.JOBSPY_COUNTRY_INDEED,
                "is_remote": is_remote,
                "verbose": 0,
            }
            if "google" in sites:
                kwargs["google_search_term"] = f"{search_query} jobs near {location_value}"

            try:
                frame = scrape_jobs(**kwargs)
            except Exception as exc:
                print(f"[JobSpy] Error en {location_value}: {exc}")
                self.problem = str(exc)[:200]
                continue
            for site, error in frame.attrs.get("errors", {}).items():
                self.blocked[f"JobSpy/{site}"] = block_reason(error)

            for _, row in frame.astype(object).fillna("").iterrows():
                link = str(row.get("job_url", "")).strip()
                title = str(row.get("title", "")).strip()
                if not link or not title:
                    continue
                date_posted = row.get("date_posted", "")
                if hasattr(date_posted, "strftime"):
                    date_posted = date_posted.strftime("%Y-%m-%d")
                date_posted = str(date_posted).strip() or "Reciente"
                low, high = yearly_euros(*(row.get(name) for name in ("min_amount", "max_amount", "interval", "currency")))
                source = str(row.get("site", "JobSpy")).strip() or "JobSpy"
                jobs.append({
                    "title": title,
                    "company": str(row.get("company", "No especificada")).strip() or "No especificada",
                    "location": str(row.get("location", location_value)).strip() or location_value,
                    "link": link,
                    "description": str(row.get("description", title)).strip() or title,
                    "date_posted": date_posted,
                    "source": f"JobSpy/{source}",
                    "is_remote": bool(row.get("is_remote", False)),
                    "salary_raw": f"{low} - {high}" if low else "",
                    "salary_min": low,
                    "salary_max": high,
                })

        # Job boards can return the same posting across several providers.
        unique: Dict[str, Dict[str, Any]] = {}
        for job in jobs:
            unique.setdefault(job["link"], job)
        result = list(unique.values())
        # Count unique results per source, after merging locations and URLs.
        jobs_by_site = {site: 0 for site in sites}
        for job in result:
            source = job.get("source", "").removeprefix("JobSpy/")
            jobs_by_site[source] = jobs_by_site.get(source, 0) + 1
        for site in sites:
            site_count = jobs_by_site.get(site, 0)
            print(f"[JobSpy/{site}] {site_count} ofertas encontradas para '{search_query}'")
        print(f"[JobSpy] Total único: {len(result)} ofertas para '{search_query}'")
        return result
