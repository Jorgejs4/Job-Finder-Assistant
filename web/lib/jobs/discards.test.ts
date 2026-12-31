import { describe, expect, it } from "vitest";
import { planRefilter } from "./archive-rules";
import { archivedBy, withDiscards, type Discard } from "./discards";
import { toJob, type Job } from "./types";

let next = 0;
const job = (title: string, extra: Partial<Job> = {}): Job => ({ ...toJob({ id: String(next++), title, company: `Empresa ${next}`, score: 60, created_at: "2026-12-01" }), ...extra });
const gone = (title: string, reason: Discard, extra: Partial<Job> = {}) => job(title, { archived: true, archiveReason: archivedBy(reason), ...extra });
/** Lo que pierde cada una de `jobs` tras descartar otras, con ofertas de sobra alrededor para que las palabras tengan su peso real. */
const OTHERS = ["Junior Data Analyst", "Técnico de soporte", "Backend Developer Python", "Ingeniero de redes", "Junior Java Developer", "Analista funcional", "Técnico de sistemas", "Junior Frontend Developer", "Ingeniero de datos", "QA Tester Junior"];
const drops = (discarded: Job[], ...jobs: Job[]) => { const all = withDiscards([...jobs, ...discarded, ...OTHERS.map((title) => job(title))]); return jobs.map((_, i) => all[i].drop?.points ?? 0); };

describe("descartar con motivo", () => {
  it("baja las parecidas y deja en paz las que solo comparten palabras corrientes", () => {
    const [same, near, common, other] = drops([gone("Programador COBOL AS/400", "boring")], job("Programador COBOL AS/400"), job("Programador/a junior COBOL"), job("Técnico de soporte junior"), job("Diseñadora gráfica"));
    expect([same, common, other]).toEqual([15, 0, 0]);
    expect(near).toBeGreaterThan(5);
    expect(near).toBeLessThan(same);
  });
  it("varios descartes pesan más que uno, con un tope", () => {
    const discarded = Array.from({ length: 6 }, () => gone("Shopify Developer", "boring"));
    const [one] = drops(discarded.slice(0, 1), job("Shopify Developer")), [many] = drops(discarded, job("Shopify Developer"));
    expect(many).toBeGreaterThan(one);
    expect(many).toBeLessThanOrEqual(30);
  });
  it("«pide mucho» no toca las que piden menos y «mal pagada» las que pagan más o no lo dicen", () => {
    expect(drops([gone("DevOps Engineer", "demanding", { experience: 2 })], job("DevOps Engineer", { experience: 3 }), job("DevOps Engineer", { experience: 0 }), job("DevOps Engineer"))).toEqual([15, 0, 0]);
    expect(drops([gone("DevOps Engineer", "underpaid", { salary: 18000 })], job("DevOps Engineer", { salary: 17000 }), job("DevOps Engineer", { salary: 30000 }), job("DevOps Engineer"))).toEqual([15, 0, 0]);
  });
  it("no toca candidaturas, archivadas ni sin analizar, y sin motivo no baja nada", () => {
    expect(drops([gone("Scrum Master", "boring")], job("Scrum Master", { status: "Interesado" }), job("Scrum Master", { archived: true }), job("Scrum Master", { score: null }))).toEqual([0, 0, 0]);
    expect(drops([job("Scrum Master", { archived: true, archiveReason: archivedBy() })], job("Scrum Master"))).toEqual([0]);
  });
  it("explica la bajada y ni el buscador ni el filtro recuperan la descartada", () => {
    const [mine] = withDiscards([job("Scrum Master"), gone("Scrum Master", "underpaid", { company: "Acme" }), gone("Scrum Master", "boring")]);
    expect(mine).toMatchObject({ score: 45, drop: { points: 15, like: "Scrum Master", reason: "No me interesa" } });
    expect(planRefilter([{ id: "1", title: "", location: "Sevilla", description: "", status: "Nuevo", archived: true, archive_reason: archivedBy("demanding"), score: 90, mode: "Remoto" }], ["Sevilla"])).toEqual([]);
    expect(archivedBy("demanding").toLowerCase()).toContain("manual"); // Lo que mira worker/tenant_worker.py.
  });
});
