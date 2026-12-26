import { describe, expect, it } from "vitest";
import { baseCvSchema } from "./types";
import { sampleBase } from "./fixtures";

describe("baseCvSchema", () => {
  it("acepta CV sin proyectos", () => {
    expect(baseCvSchema.safeParse({ ...sampleBase, projects: [] }).success).toBe(true);
  });
  it("rechaza ids repetidos", () => {
    const e = sampleBase.experience[0];
    expect(baseCvSchema.safeParse({ ...sampleBase, experience: [e, e] }).success).toBe(false);
  });
  it("rechaza nombre vacío", () => {
    expect(baseCvSchema.safeParse({ ...sampleBase, name: "  " }).success).toBe(false);
  });
});
