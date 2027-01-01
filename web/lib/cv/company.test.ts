import { beforeEach, describe, expect, it, vi } from "vitest";
import { fetchNews, parseNews, researchCompany, shortName } from "./company";
import { MemoryRepo } from "./memory-repo";

const item = (title: string, date: string, link = "https://news.google.com/a") => `<item><title>${title} - Diario</title><link>${link}</link><pubDate>${date}</pubDate><source url="https://d.es">Diario</source></item>`;
const xml = `<rss>${item("Acme Ibéria abre sede", "Mon, 01 Jun 2026 10:00:00 GMT")}${item("ACME IBERIA &amp; socios contratan", "Tue, 01 Sep 2026 10:00:00 GMT")}${item("Otra cosa distinta", "Tue, 01 Sep 2026 10:00:00 GMT")}${item("Acme Iberia sin enlace seguro", "Tue, 01 Sep 2026 10:00:00 GMT", "javascript:alert(1)")}</rss>`;
let repo: MemoryRepo;
const generate = vi.fn(), news = vi.fn();

beforeEach(() => {
  repo = new MemoryRepo();
  repo.jobs = [{ id: "j1", title: "Backend", company: "Acme Iberia, S.L.", description: "Somos Acme.", tech: [] }];
  generate.mockReset().mockResolvedValue({ name: "Acme Iberia, S.L.", about: "Hace software." });
  news.mockReset().mockResolvedValue([]);
});

describe("ficha de la empresa", () => {
  it("se queda con las noticias que la nombran, de la más reciente a la más antigua", () => {
    const found = parseNews(xml, "Acme Iberia");
    expect(found.map((n) => n.title)).toEqual(["ACME IBERIA & socios contratan", "Acme Ibéria abre sede"]);
    expect(found[0]).toMatchObject({ source: "Diario", date: "2026-09-01T10:00:00.000Z" });
  });
  it("quita la forma jurídica", () => {
    expect(["Acme Iberia, S.L.", "Acme S.A.U.", "Acme Inc", "Visa", "Tesla"].map(shortName)).toEqual(["Acme Iberia", "Acme", "Acme", "Visa", "Tesla"]);
  });
  it("distingue no poder consultar de no haber noticias", async () => {
    expect(await fetchNews("Acme", async () => new Response("", { status: 429 }))).toBeNull();
    expect(await fetchNews("Acme", async () => new Response("<rss/>"))).toEqual([]);
  });
  it("guarda la ficha sin perder el resto del análisis", async () => {
    repo.analyses.set("j1", { match_score: 80 });
    const research = await researchCompany(repo, generate, "j1", 5, news);
    expect(research).toEqual({ name: "Acme Iberia", about: "Hace software.", news: [] });
    expect(repo.analyses.get("j1")).toEqual({ match_score: 80, company_research: research });
    expect([news.mock.calls[0][0], repo.usage]).toEqual(["Acme Iberia", ["company"]]);
  });
  it("si la oferta oculta la empresa no busca noticias", async () => {
    generate.mockResolvedValue({ name: "", about: "" });
    expect((await researchCompany(repo, generate, "j1", 5, news)).news).toEqual([]);
    expect(news).not.toHaveBeenCalled();
  });
});
