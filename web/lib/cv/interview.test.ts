import { beforeEach, describe, expect, it, vi } from "vitest";
import { sampleBase } from "./fixtures";
import { prepareInterview } from "./interview";
import { MemoryRepo } from "./memory-repo";

const OFFER = "Buscamos backend con Python y Kubernetes para un equipo de 40 personas. ".repeat(5);
const prep = { technical_questions: [{ question: "¿Qué es una API?", answer: "He desarrollado APIs en Python." }], behavioral_questions: [], key_topics: ["Python"], preparation_tips: [] };
let repo: MemoryRepo;
const generate = vi.fn();
const run = (limit = 50) => prepareInterview(repo, generate, "j1", limit);

beforeEach(() => {
  repo = new MemoryRepo();
  repo.jobs = [{ id: "j1", title: "Backend", company: "Acme X", description: OFFER, tech: [] }];
  repo.bases = [{ id: "b1", status: "confirmed", content: structuredClone(sampleBase), confirmed_facts: [{ value: "Docker", context: "en casa" }], photo_path: null, source_path: null }];
  generate.mockReset().mockResolvedValue(structuredClone(prep));
});

describe("preparar la entrevista", () => {
  it("crea las preguntas con tu CV y las guarda sin perder el resto del análisis", async () => {
    repo.analyses.set("j1", { match_score: 80, tailored_advice: "x", interview_prep: null });
    expect(await run()).toEqual(prep);
    expect(repo.analyses.get("j1")).toEqual({ match_score: 80, tailored_advice: "x", interview_prep: prep });
    for (const text of ["Docker (contexto: en casa)", "Kubernetes", "Lucía", "Tienda", "úsalo de ejemplo"]) expect(generate.mock.calls[0][0]).toContain(text);
    expect([repo.usage, repo.outcomes]).toEqual([["interview"], ["ok"]]);
  });
  it("exige CV confirmado y texto suficiente sin gastar cuota", async () => {
    repo.jobs[0].description = "corta";
    await expect(run()).rejects.toMatchObject({ status: 422, code: "offer_text_required", message: expect.stringContaining("Crear CV") });
    repo.bases = [];
    await expect(run()).rejects.toMatchObject({ status: 409, code: "base_cv_required" });
    expect([repo.usage, generate.mock.calls.length]).toEqual([[], 0]);
  });
  it("respeta el límite diario", async () => {
    await expect(run(0)).rejects.toMatchObject({ status: 429, code: "daily_limit" });
    expect([repo.analyses.size, generate.mock.calls.length]).toEqual([0, 0]);
  });
});
