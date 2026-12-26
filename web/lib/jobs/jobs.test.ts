import { describe, expect, it } from "vitest";
import { workflowConfigSchema } from "../workflow-config";
import { archiveReason, planRefilter, workMode, type RuleInput } from "./archive-rules";
import { countBy, daysSince, median, NO_FILTERS, queryJobs, skillDemand, toCsv } from "./query";
import { parseSalary, toJob, type Job } from "./types";

const job = (extra: Partial<Job>): Job => ({ id: "1", title: "Backend", company: "Acme", location: "Sevilla", source: "Indeed", status: "Nuevo", archived: false, archiveReason: "", createdAt: "2026-12-01", score: 50, mode: "Remoto", salary: 30000, salaryEstimated: false, tech: [], ...extra });
const rule = (extra: Partial<RuleInput>): RuleInput => ({ id: "1", title: "Backend", location: "Sevilla, España", description: "", status: "Nuevo", archived: false, archive_reason: null, score: 50, mode: "Presencial", ...extra });

describe("ofertas", () => {
  it("entiende los formatos de salario y descarta lo que no es anual", () => {
    expect(["38000", "38.000 €", "38.000,50 €", "30k - 40k", "38.000 - 45.000 €", 32000, "15 €/hora", "", null, "A convenir"].map(parseSalary))
      .toEqual([38000, 38000, 38000, 30000, 38000, 32000, 0, 0, 0, 0]);
  });
  it("normaliza filas de la base de datos", () => {
    const result = toJob({ id: "a", title: "T", source: "JobSpy/linkedin", status: "Interesante", score: 0, estimated: "32000", is_estimate: true, is_remote: true });
    expect(result).toMatchObject({ source: "LinkedIn", status: "Interesado", score: 0, salary: 32000, salaryEstimated: true, mode: "Remoto", tech: [] });
    expect(toJob({ id: "b", score: null }).score).toBeNull();
  });
  it("separa las vistas: un encaje de 0 está analizado", () => {
    const jobs = [job({ id: "a", score: 0 }), job({ id: "b", score: null }), job({ id: "c", archived: true })];
    const ids = (view: "active" | "unanalyzed" | "archived") => queryJobs(jobs, view, NO_FILTERS).map((x) => x.id);
    expect([ids("active"), ids("unanalyzed"), ids("archived")]).toEqual([["a"], ["b"], ["c"]]);
  });
  it("busca sin acentos por varias palabras y combina filtros", () => {
    const jobs = [job({ id: "a", title: "Programación Python", company: "Beta" }), job({ id: "b", tech: ["Python"], salary: 0 })];
    expect(queryJobs(jobs, "active", { ...NO_FILTERS, search: "programacion beta" }).map((x) => x.id)).toEqual(["a"]);
    expect(queryJobs(jobs, "active", { ...NO_FILTERS, search: "PYTHON", minSalary: 20000 }).map((x) => x.id)).toEqual(["a"]);
  });
  it("ordena por encaje, salario y fecha", () => {
    const jobs = [job({ id: "a", score: 10, salary: 9e4 }), job({ id: "b", score: 90, createdAt: "2026-11-01" }), job({ id: "c", score: 20, createdAt: "2026-12-20", salary: 0 })];
    const ids = (sort: "score" | "salary" | "recent") => queryJobs(jobs, "active", { ...NO_FILTERS, sort }).map((x) => x.id).join("");
    expect([ids("score"), ids("salary"), ids("recent")]).toEqual(["bca", "abc", "cab"]);
  });
  it("calcula las estadísticas", () => {
    expect([median([]), median([3, 1, 2]), median([1, 2])]).toEqual([0, 2, 2]);
    expect(countBy([job({ mode: "" }), job({}), job({})], (x) => x.mode)).toEqual([{ name: "Remoto", count: 2 }]);
    expect(skillDemand([job({ tech: ["Python", "python", "SQL"] }), job({ tech: ["Python"] })], ["PYTHON"])).toEqual([{ name: "Python", count: 2, owned: true }, { name: "SQL", count: 1, owned: false }]);
    expect(daysSince("2026-12-01T00:00:00Z", Date.parse("2026-12-06T12:00:00Z"))).toBe(5);
  });
  it("protege el CSV de fórmulas y comillas", () => {
    const csv = toCsv([job({ title: '=HYPERLINK("x")' })]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe("reglas de archivado", () => {
  it("decide la modalidad por ubicación, título y descripción antes que por la IA", () => {
    expect([workMode(rule({ location: "Remoto" })), workMode(rule({ title: "Dev híbrido" })), workMode(rule({ mode: "Remoto", location: "Madrid, España" })), workMode(rule({ mode: "Remoto", location: "España" }))])
      .toEqual(["Remoto", "Híbrido", "Presencial", "Remoto"]);
  });
  it("archiva lo que queda fuera de cualquiera de tus ubicaciones", () => {
    expect(archiveReason(rule({ location: "Madrid, España" }), ["Sevilla", "Remoto"])).toBe("Presencial fuera de tus ubicaciones");
    expect(archiveReason(rule({ location: "Málaga, España" }), ["Sevilla", "malaga"])).toBeNull();
    expect(archiveReason(rule({ location: "Madrid, España" }), ["Remoto"])).toBeNull();
    expect(archiveReason(rule({ score: 5 }), ["Sevilla"])).toContain("Encaje");
  });
  it("respeta lo manual, lo no analizado y las candidaturas en marcha", () => {
    const out = { location: "Madrid, España" };
    expect(planRefilter([rule({ ...out, status: "Aplicado" }), rule({ ...out, score: null }), rule({ archived: true, archive_reason: "Archivado manualmente" }), rule({ archived: true, archive_reason: "manual" })], ["Sevilla"])).toEqual([]);
    expect(planRefilter([rule({ id: "x", archived: true, archive_reason: "match < 10% (5%)" }), rule({ id: "y", ...out })], ["Sevilla"]))
      .toEqual([{ id: "x", archived: false, reason: null }, { id: "y", archived: true, reason: "Presencial fuera de tus ubicaciones" }]);
  });
});

describe("configuración", () => {
  it("rellena valores y rechaza lo que el buscador no aceptaría", () => {
    expect(workflowConfigSchema.parse({ locations: ["Sevilla", "Sevilla"] })).toMatchObject({ locations: ["Sevilla"], frequency_hours: 12 });
    for (const bad of [{ locations: [] }, { schedule_time: "25:00" }, { frequency_hours: 0 }, { max_jobs_per_scraper: 5000 }]) expect(workflowConfigSchema.safeParse(bad).success).toBe(false);
  });
});
