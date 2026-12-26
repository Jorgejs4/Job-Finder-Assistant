import { describe, expect, it } from "vitest";
import { assembleCv, lockFixedFacts } from "./assemble";
import { InvalidAiResponse } from "./errors";
import { sampleBase } from "./fixtures";
import type { AiCv } from "./types";

const ai = (patch: Partial<AiCv> = {}): AiCv => ({
  summary: "Backend con Python",
  experience: [{ id: "e1", bullets: ["APIs REST en Python"] }],
  projects: [{ id: "p1", description: "Tienda web" }],
  skills: ["fastapi", "Kubernetes"],
  missing_skills: ["Docker"],
  ...patch,
});

describe("assembleCv", () => {
  it("rechaza ids desconocidos o repetidos", () => {
    expect(() => assembleCv(ai({ experience: [{ id: "x", bullets: ["a"] }] }), sampleBase)).toThrow(InvalidAiResponse);
    expect(() => assembleCv(ai({ projects: [{ id: "p1", description: "a" }, { id: "p1", description: "b" }] }), sampleBase)).toThrow(InvalidAiResponse);
  });
  it("copia los hechos fijos aunque la IA envíe otros", () => {
    const hostile = ai({ experience: [{ id: "e1", bullets: ["APIs"], role: "CEO", company: "Otra", period: "1990" } as never] });
    const { content } = assembleCv(hostile, sampleBase);
    expect(content.experience[0]).toEqual({ ...sampleBase.experience[0], bullets: ["APIs"] });
    expect(content.name).toBe(sampleBase.name);
    expect(content.contact).toBe(sampleBase.contact);
    expect(content.education).toEqual(sampleBase.education);
  });
  it("conserva las experiencias omitidas", () => {
    expect(assembleCv(ai(), sampleBase).content.experience[1]).toEqual(sampleBase.experience[1]);
  });
  it("solo admite habilidades del CV base y prioriza las elegidas", () => {
    const { content, missingSkills } = assembleCv(ai(), sampleBase);
    expect(content.skills).toEqual([{ category: "Backend", items: ["FastAPI", "Python"] }, { category: "Datos", items: ["PostgreSQL"] }]);
    expect(missingSkills).toEqual(["Kubernetes", "Docker"]);
  });
});

describe("lockFixedFacts", () => {
  it("restaura puesto, empresa, fechas y habilidades ajenas en una edición", () => {
    const edited = structuredClone(sampleBase);
    edited.name = "Otra";
    edited.experience[0].company = "Google";
    edited.experience[0].bullets = ["Texto mío"];
    edited.skills[0].items.push("Rust");
    const out = lockFixedFacts(edited, sampleBase);
    expect(out.name).toBe(sampleBase.name);
    expect(out.experience[0].company).toBe("Acme");
    expect(out.experience[0].bullets).toEqual(["Texto mío"]);
    expect(out.skills[0].items).toEqual(["Python", "FastAPI"]);
  });
  it("permite quitar una experiencia, pero no inventar otra", () => {
    expect(lockFixedFacts({ ...sampleBase, experience: [sampleBase.experience[0]] }, sampleBase).experience).toHaveLength(1);
    expect(() => lockFixedFacts({ ...sampleBase, experience: [{ ...sampleBase.experience[0], id: "nuevo" }] }, sampleBase)).toThrow();
  });
});
