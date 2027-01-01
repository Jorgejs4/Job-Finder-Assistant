import httpx

from scrapers.company_scraper import SOURCE, CompanyScraper, companies_due, slugs

PAGES = {
    "boards-api.greenhouse.io/v1/boards/acmelabs/jobs": {"jobs": [
        {"title": "Backend", "absolute_url": "https://gh/1", "location": {"name": "Madrid, Spain"}, "content": "&lt;p&gt;Python&lt;/p&gt;", "updated_at": "2027-01-01T10:00:00Z"},
        {"title": "Sales", "absolute_url": "https://gh/2", "location": {"name": "New York"}}]},
    "api.lever.co/v0/postings/acme-labs": [
        {"text": "Data", "hostedUrl": "https://lv/1", "country": "ES", "categories": {"location": "Sevilla"}, "descriptionPlain": "SQL"}],
    "api.ashbyhq.com/posting-api/job-board/acmelabs": {"jobs": [
        {"title": "Dev", "jobUrl": "https://as/1", "location": "Remote Europe", "isRemote": True, "descriptionPlain": "JS", "publishedAt": "2027-01-01T00:00:00Z"},
        {"title": "US dev", "jobUrl": "https://as/2", "location": "Remote US", "isRemote": True}]},
    "api.smartrecruiters.com/v1/companies/acmelabs/postings": {"content": [
        {"id": "7", "name": "Soporte", "location": {"city": "Málaga", "country": "es"}, "releasedDate": "2027-01-01T00:00:00Z"}]},
    "api.smartrecruiters.com/v1/companies/acmelabs/postings/7": {"applyUrl": "https://sr/7", "jobAd": {"sections": {"jobDescription": {"text": "Redes"}}}},
}


def scraper(companies, handler=None):
    def default(request):
        page = PAGES.get(f"{request.url.host}{request.url.path}")
        return httpx.Response(200, json=page) if page is not None else httpx.Response(404)
    found = CompanyScraper(companies)
    found.client = httpx.Client(transport=httpx.MockTransport(handler or default))
    return found


def test_reads_the_four_boards_and_keeps_only_offers_open_from_spain():
    found = scraper(["Acme Labs, S.L."])
    jobs = found.scrape_jobs("Backend", ["Sevilla"])
    assert sorted(job["link"] for job in jobs) == ["https://as/1", "https://gh/1", "https://lv/1", "https://sr/7"]
    assert {job["source"] for job in jobs} == {SOURCE}
    assert {job["company"] for job in jobs} == {"Acme Labs, S.L."}
    assert next(job for job in jobs if job["link"] == "https://gh/1")["description"] == "<p>Python</p>"
    assert found.scrape_jobs("Data", ["Sevilla"]) == [] and found.blocked == {}


def test_a_cut_is_recorded_and_stops_asking():
    asked = []
    found = scraper(["Acme Labs", "Otra Empresa"], lambda request: asked.append(request) or httpx.Response(429))
    assert found.scrape_jobs("x", []) == []
    assert SOURCE in found.blocked and len(asked) == 1


def test_companies_come_from_saved_offers_by_general_rules():
    assert slugs("Telefónica Tech S.A.U.") == ["telefonicatech", "telefonica-tech"]
    assert slugs("No especificada") == [] and slugs("AB") == []
    saved = [(f"Empresa {n}", "LinkedIn") for n in range(70)] + [("Fija", SOURCE)]
    week = [companies_due(saved, day) for day in range(7)]
    assert all("Fija" in due for due in week)
    assert sorted(name for due in week for name in due if name != "Fija") == sorted(name for name, _ in saved[:70])
