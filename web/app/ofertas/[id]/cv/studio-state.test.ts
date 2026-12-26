import { describe, expect, it, vi } from "vitest";
import { sampleBase } from "../../../../lib/cv/fixtures";
import type { StudioData, StudioVersion } from "../../../../lib/cv/service";
import type { CvContent } from "../../../../lib/cv/types";
import { afterSaving, canDownload, current, initialState, liveClaims, removeClaim, studioReducer } from "./studio-state";

const version = (patch: Partial<StudioVersion> = {}): StudioVersion => ({
  id: "v1", job_id: "j", kind: "cv", version: 1, language: "es", content: sampleBase, claims: [], missing_skills: [], origin: "gemini",
  instruction: null, parent_id: null, base_cv_id: "b", offer_text: "", created_at: "2026-01-01", outdated: false, untranslated: false, ...patch,
});
const data = (versions = [version()]): StudioData => ({
  job: { id: "j", title: "T", company: "C", description: "", tech: [] }, base: { content: sampleBase, facts: [], hasPhoto: false }, versions, offerText: "",
});
const loaded = studioReducer(initialState, { type: "loaded", data: data() });
const edit = (summary: string) => studioReducer(loaded, { type: "edited", content: { ...sampleBase, summary } });
const summary = (s: typeof loaded) => (current(s)!.content as CvContent).summary;

describe("studioReducer", () => {
  it("un fallo conserva la edición sin guardar", () => {
    const failed = studioReducer(studioReducer(edit("Mío"), { type: "started", task: "adjust" }), { type: "failed", message: "x" });
    expect(summary(failed)).toBe("Mío");
    expect(failed).toMatchObject({ busy: null, error: "x" });
  });
  it("recargar no pisa la edición sin guardar", () => {
    expect(summary(studioReducer(edit("Mío"), { type: "loaded", data: data([version({ id: "v2", version: 2 })]) }))).toBe("Mío");
  });
  it("cambiar de pestaña conserva la edición", () => {
    const back = studioReducer(studioReducer(edit("Mío"), { type: "tab", kind: "cover_letter" }), { type: "tab", kind: "cv" });
    expect(summary(back)).toBe("Mío");
  });
  it("guardar añade la versión y limpia la edición", () => {
    const saved = studioReducer(edit("Mío"), { type: "saved", version: version({ id: "v2", version: 2 }) });
    expect(current(saved)).toMatchObject({ id: "v2", dirty: false });
    expect(saved.data!.versions).toHaveLength(2);
  });
});

describe("descarga", () => {
  it("exige estar guardado, vigente y sin avisos", () => {
    expect(canDownload(loaded)).toBe(true);
    expect(canDownload(edit("Mío"))).toBe(false);
    const claimed = data([version({ content: { ...sampleBase, summary: "Un 30%" } })]);
    const state = studioReducer(initialState, { type: "loaded", data: claimed });
    expect(liveClaims(state)).toHaveLength(1);
    expect(canDownload(state)).toBe(false);
    expect(canDownload(studioReducer(initialState, { type: "loaded", data: data([version({ outdated: true })]) }))).toBe(false);
  });
});

describe("finished", () => {
  it("termina una tarea sin deshacer la versión recién guardada", () => {
    const saved = studioReducer(loaded, { type: "saved", version: version({ id: "v2", version: 2 }) });
    const done = studioReducer(studioReducer(saved, { type: "started", task: "pdf" }), { type: "finished" });
    expect(done.busy).toBeNull();
    expect(current(done)!.id).toBe("v2");
  });
});

describe("afterSaving", () => {
  it("guarda la edición antes de pedir otra versión", async () => {
    const calls: string[] = [];
    const save = vi.fn(async () => { calls.push("save"); return "v2"; });
    await afterSaving(edit("Mío"), save, async (parent) => { calls.push(parent); });
    expect(calls).toEqual(["save", "v2"]);
    await afterSaving(loaded, save, async (parent) => { calls.push(parent); });
    expect(calls).toEqual(["save", "v2", "v1"]);
  });
  it("no continúa si no se pudo guardar", async () => {
    const next = vi.fn();
    await expect(afterSaving(edit("Mío"), async () => { throw new Error("409"); }, next)).rejects.toThrow();
    expect(next).not.toHaveBeenCalled();
  });
});

describe("removeClaim", () => {
  const claim = (path: string, value: string) => ({ kind: "number" as const, value, path, excerpt: "" });
  it("quita solo la frase afectada", () => {
    const out = removeClaim({ ...sampleBase, summary: "Uso Python. Mejoré un 30%. Aprendo rápido." }, claim("summary", "30%")) as CvContent;
    expect(out.summary).toBe("Uso Python. Aprendo rápido.");
  });
  it("quita la viñeta entera si solo tenía esa frase", () => {
    const cv = structuredClone(sampleBase);
    cv.experience[0].bullets = ["Reduje un 30%", "APIs"];
    expect((removeClaim(cv, claim("experience.e1.bullets.0", "30%")) as CvContent).experience[0].bullets).toEqual(["APIs"]);
  });
  it("quita el párrafo de la carta, pero nunca el último", () => {
    expect(removeClaim({ paragraphs: ["Un 30%.", "Hola."] }, claim("paragraphs.0", "30%"))).toEqual({ paragraphs: ["Hola."] });
    expect(removeClaim({ paragraphs: ["Un 30%."] }, claim("paragraphs.0", "30%"))).toEqual({ paragraphs: ["Un 30%."] });
  });
  it("ignora mayúsculas y no confunde cifras contenidas en otras", () => {
    const tech = { kind: "technology" as const, value: "Docker", path: "summary", excerpt: "" };
    expect((removeClaim({ ...sampleBase, summary: "Uso docker. Hola." }, tech) as CvContent).summary).toBe("Hola.");
    const cv = { ...sampleBase, summary: "Trabajo desde 2022 con Python. Lideré 2 equipos." };
    expect((removeClaim(cv, claim("summary", "2")) as CvContent).summary).toBe("Trabajo desde 2022 con Python.");
  });
});
