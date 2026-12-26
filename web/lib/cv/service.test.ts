import { beforeEach, describe, expect, it, vi } from "vitest";
import { confirmFact, getStudio, loadPrintable, runAction } from "./service";
import { InvalidAiResponse } from "./errors";
import { MemoryRepo } from "./memory-repo";
import { sampleBase } from "./fixtures";
import type { CvContent } from "./types";

const OFFER = "Buscamos backend con Python y Kubernetes para un equipo de 40 personas. ".repeat(5);
const ai = { summary: "Backend con Python", experience: [{ id: "e1", bullets: ["APIs en Python"] }], projects: [], skills: ["Python"], missing_skills: ["Kubernetes"] };
let repo: MemoryRepo;
const generate = vi.fn();
const run = (action: unknown) => runAction(repo, generate, "j1", action, 50);
const gen = (extra = {}) => run({ action: "generate", kind: "cv", language: "es", ...extra });

beforeEach(async () => {
  repo = new MemoryRepo();
  repo.jobs = [{ id: "j1", title: "Backend", company: "Acme X", description: OFFER, tech: ["Python", "Kubernetes"] }];
  repo.bases = [{ id: "b1", status: "confirmed", content: structuredClone(sampleBase), confirmed_facts: [], photo_path: null, source_path: null }];
  generate.mockReset().mockResolvedValue(structuredClone(ai));
});

describe("generar", () => {
  it("guarda la primera versión", async () => {
    const doc = await gen();
    expect(doc).toMatchObject({ version: 1, origin: "gemini", missing_skills: ["Kubernetes"], claims: [] });
  });
  it("exige oferta propia, CV confirmado y texto suficiente", async () => {
    await expect(runAction(repo, generate, "otra", { action: "generate", kind: "cv", language: "es" }, 50)).rejects.toMatchObject({ status: 404 });
    repo.jobs[0].description = "corta";
    await expect(gen()).rejects.toMatchObject({ status: 422, code: "offer_text_required" });
    repo.bases = [];
    await expect(gen()).rejects.toMatchObject({ status: 409, code: "base_cv_required" });
    expect(repo.usage).toEqual([]);
  });
  it("reutiliza el texto pegado en la carta", async () => {
    repo.jobs[0].description = "corta";
    await gen({ offerText: OFFER });
    generate.mockResolvedValue({ paragraphs: ["Hola"], missing_skills: [] });
    const letter = await run({ action: "generate", kind: "cover_letter", language: "es" });
    expect(letter.offer_text).toBe(OFFER.trim());
  });
  it("no guarda nada si Gemini falla", async () => {
    generate.mockRejectedValue(new InvalidAiResponse());
    await expect(gen()).rejects.toMatchObject({ status: 502 });
    expect(repo.docs).toEqual([]);
  });
  it("rechaza acciones mal formadas", async () => {
    await expect(run({ action: "borrar" })).rejects.toMatchObject({ status: 400 });
    await expect(run({ action: "adjust", kind: "cv", parentId: "x", instruction: " " })).rejects.toMatchObject({ status: 400 });
  });
});

describe("editar, ajustar y restaurar", () => {
  it("no deja cambiar empresa ni fechas", async () => {
    const first = await gen();
    const content = structuredClone(first.content) as CvContent;
    content.experience[0].company = "Google";
    content.experience[0].bullets = ["Reduje un 30%"];
    const doc = await run({ action: "edit", kind: "cv", parentId: first.id, content });
    expect((doc.content as CvContent).experience[0].company).toBe("Acme");
    expect(doc.claims.map((c) => c.value)).toEqual(["30%"]);
    expect(repo.usage).toHaveLength(1);
  });
  it("detecta dos ediciones simultáneas", async () => {
    const first = await gen();
    const edit = () => run({ action: "edit", kind: "cv", parentId: first.id, content: first.content });
    const results = await Promise.allSettled([edit(), edit()]);
    expect(results.map((r) => r.status).sort()).toEqual(["fulfilled", "rejected"]);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason).toMatchObject({ status: 409 });
  });
  it("ajusta con la instrucción y conserva el texto de la oferta", async () => {
    const first = await gen();
    const doc = await run({ action: "adjust", kind: "cv", parentId: first.id, instruction: "Más corto" });
    expect(doc).toMatchObject({ version: 2, origin: "adjust", instruction: "Más corto", offer_text: first.offer_text });
    expect(generate.mock.calls[1][0]).toContain("Más corto");
  });
  it("restaura como versión nueva", async () => {
    const first = await gen();
    const content = { ...(first.content as CvContent), summary: "Otro" };
    await run({ action: "edit", kind: "cv", parentId: first.id, content });
    const doc = await run({ action: "restore", kind: "cv", versionId: first.id });
    expect(doc).toMatchObject({ version: 3, origin: "restore" });
    expect((doc.content as CvContent).summary).toBe("Backend con Python");
  });
});

describe("avisos y descarga", () => {
  it("un hecho confirmado elimina solo su aviso y desbloquea el PDF", async () => {
    generate.mockResolvedValue({ ...ai, summary: "Mejoré un 25% y un 60%" });
    const doc = await gen();
    await expect(loadPrintable(repo, doc.id)).rejects.toMatchObject({ status: 409, code: "claims_pending" });
    await confirmFact(repo, { value: "25%", context: "Mejoré un 25% y un 60%" });
    expect((await getStudio(repo, "j1")).versions[0].claims.map((c) => c.value)).toEqual(["60%"]);
    await confirmFact(repo, { value: "60%", context: "" });
    await expect(loadPrintable(repo, doc.id)).resolves.toMatchObject({ kind: "cv" });
  });
  it("actualiza los hechos fijos si cambia el CV base", async () => {
    const doc = await gen();
    repo.bases[0].content.contact = "nuevo@example.com";
    expect(((await loadPrintable(repo, doc.id)).content as CvContent).contact).toBe("nuevo@example.com");
  });
  it("pide regenerar si el CV base ya no tiene esos apartados", async () => {
    const doc = await gen();
    for (const list of [repo.bases[0].content.experience, repo.bases[0].content.education, repo.bases[0].content.projects]) list.forEach((x) => { x.id = `otro-${x.id}`; });
    expect((await getStudio(repo, "j1")).versions[0].outdated).toBe(true);
    await expect(loadPrintable(repo, doc.id)).rejects.toMatchObject({ code: "outdated" });
    await expect(run({ action: "edit", kind: "cv", parentId: doc.id, content: doc.content })).rejects.toMatchObject({ code: "outdated" });
    generate.mockResolvedValue({ ...ai, experience: [] });
    await expect(gen()).resolves.toMatchObject({ version: 2 });
  });
});

describe("fallos de la revisión", () => {
  it("ajustar respeta lo que el usuario quitó", async () => {
    const first = await gen();
    const content = structuredClone(first.content) as CvContent;
    content.experience = content.experience.filter((e) => e.id === "e1");
    content.projects = [];
    content.skills = content.skills.filter((s) => s.category === "Backend");
    const edited = await run({ action: "edit", kind: "cv", parentId: first.id, content });
    generate.mockResolvedValue({ ...ai, experience: [], projects: [{ id: "p1", description: "Vuelve" }] });
    const doc = (await run({ action: "adjust", kind: "cv", parentId: edited.id, instruction: "Más corto" })).content as CvContent;
    expect(doc.experience.map((e) => [e.id, e.bullets])).toEqual([["e1", ["APIs en Python"]]]);
    expect(doc.projects).toEqual([]);
    expect(doc.skills.map((s) => s.category)).toEqual(["Backend"]);
  });
  it("ajustar puede quitar un proyecto", async () => {
    const first = await gen();
    expect((first.content as CvContent).projects).toHaveLength(1);
    const doc = await run({ action: "adjust", kind: "cv", parentId: first.id, instruction: "Quita Tienda" });
    expect((doc.content as CvContent).projects).toEqual([]);
  });
  it("comprueba la carta aunque la oferta no esté analizada", async () => {
    repo.jobs[0].tech = [];
    generate.mockResolvedValue({ paragraphs: ["Tengo experiencia con Kubernetes."], missing_skills: ["Kubernetes"] });
    const doc = await run({ action: "generate", kind: "cover_letter", language: "es" });
    expect(doc.claims.map((c) => c.value)).toEqual(["Kubernetes"]);
  });
  it("la carta aprovecha lo que ya detectó el CV y lo conserva al ajustar", async () => {
    repo.jobs[0].tech = [];
    await gen();
    generate.mockResolvedValue({ paragraphs: ["Domino Kubernetes."], missing_skills: [] });
    const letter = await run({ action: "generate", kind: "cover_letter", language: "es" });
    expect(letter.claims).toHaveLength(1);
    expect((await run({ action: "adjust", kind: "cover_letter", parentId: letter.id, instruction: "x" })).claims).toHaveLength(1);
  });
  it("borrar un proyecto del CV base no inutiliza las versiones", async () => {
    const doc = await gen();
    repo.bases[0].content.projects = [];
    const version = (await getStudio(repo, "j1")).versions[0];
    expect(version.outdated).toBe(false);
    expect((version.content as CvContent).projects).toEqual([]);
    await expect(loadPrintable(repo, doc.id)).resolves.toBeTruthy();
    await expect(run({ action: "edit", kind: "cv", parentId: doc.id, content: doc.content })).resolves.toMatchObject({ version: 2 });
  });
  it("ajustar no apaga los avisos de tecnologías que faltan", async () => {
    repo.jobs[0].tech = [];
    const first = await gen();
    generate.mockResolvedValue({ ...ai, summary: "Domino Kubernetes", missing_skills: [] });
    const doc = await run({ action: "adjust", kind: "cv", parentId: first.id, instruction: "Añade Kubernetes" });
    expect(doc.claims.map((c) => c.value)).toEqual(["Kubernetes"]);
  });
});
