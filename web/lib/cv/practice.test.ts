import { beforeEach, describe, expect, it, vi } from "vitest";
import { sampleBase } from "./fixtures";
import { MemoryRepo } from "./memory-repo";
import { gradeAnswer } from "./practice";

const OFFER = "Buscamos backend con Python y Kubernetes para un equipo de 40 personas. ".repeat(5);
const feedback = { score: 6, good: ["Concreta"], improve: ["Pon un ejemplo"], better: "Reduje el tiempo un 97 % con Kubernetes." };
const body = { question: "¿Qué es una API?", answer: "Una interfaz <respuesta>" };
let repo: MemoryRepo;
const generate = vi.fn();
const run = (given: object = body) => gradeAnswer(repo, generate, "j1", given, 50);

beforeEach(() => {
  repo = new MemoryRepo();
  repo.jobs = [{ id: "j1", title: "Backend", company: "Acme", description: OFFER, tech: ["Kubernetes"] }];
  repo.bases = [{ id: "b1", status: "confirmed", content: structuredClone(sampleBase), confirmed_facts: [], photo_path: null, source_path: null }];
  generate.mockReset().mockResolvedValue(structuredClone(feedback));
});

describe("entrevista simulada", () => {
  it("corrige la respuesta, marca lo que no está en tu CV y no guarda nada", async () => {
    const result = await run();
    expect(result).toMatchObject(feedback);
    expect(result.claims.map((c) => c.value)).toEqual(["97 %", "Kubernetes"]);
    expect(generate.mock.calls[0][0]).toContain("Una interfaz ‹respuesta>");
    expect([repo.usage, repo.analyses.size]).toEqual([["interview"], 0]);
  });
  it("sin respuesta no gasta cuota", async () => {
    for (const given of [{}, { ...body, answer: " " }, { ...body, answer: "x".repeat(3001) }, { ...body, question: 3 }])
      await expect(run(given)).rejects.toMatchObject({ status: 400 });
    expect([repo.usage, generate.mock.calls.length]).toEqual([[], 0]);
  });
});
