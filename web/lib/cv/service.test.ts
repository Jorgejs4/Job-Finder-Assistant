import { beforeEach, describe, expect, it, vi } from "vitest";
import { confirmFact, getStudio, loadPrintable, runAction } from "./service";
import { InvalidAiResponse } from "./errors";
import { MemoryRepo } from "./memory-repo";
import { sampleBase } from "./fixtures";
import { translationSchema } from "./translate";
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

describe("documentos en inglés", () => {
  const EN: Record<string, string> = {
    Desarrolladora: "Developer", Becaria: "Intern", Datos: "Data", Tienda: "Online shop", "Tienda web con React": "Online shop built with React",
    "Soporte a usuarios": "User support", "Trabajo en equipo": "Teamwork", "2022 - Actualidad": "2022 - Present",
    "lucia@example.com | Sevilla, España": "lucia@example.com | Seville, Spain", "Inteligencia Artificial": "Artificial Intelligence",
  };
  const translations = () => generate.mock.calls.filter((c) => c[1] === translationSchema).length;
  const answer = (doc: object) => generate.mockImplementation(async (prompt: string, schema: unknown) => {
    if (schema !== translationSchema) return structuredClone(doc);
    const texts: { id: string; text: string }[] = JSON.parse(prompt.match(/<textos>\n(.*)\n<\/textos>/)![1]);
    return { items: texts.map(({ id, text }) => ({ id, text: EN[text] ?? text })) };
  });
  beforeEach(() => {
    const base = repo.bases[0].content;
    base.contact = "lucia@example.com | Sevilla, España";
    base.experience[0].period = "2022 - Actualidad";
    base.skills.push({ category: "Otras", items: ["Trabajo en equipo", "Inteligencia Artificial"] });
    answer({ ...ai, summary: "Backend developer" });
  });

  it("traduce puestos, fechas, categorías, habilidades, contacto y lo que Gemini omitió", async () => {
    const doc = (await gen({ language: "en" })).content as CvContent;
    expect(doc.experience.map((e) => [e.role, e.company, e.period])).toEqual([["Developer", "Acme", "2022 - Present"], ["Intern", "Beta", "2021"]]);
    expect(doc.experience[1].bullets).toEqual(["User support"]);
    expect(doc.projects[0]).toMatchObject({ name: "Online shop", description: "Online shop built with React" });
    expect(doc.skills.map((s) => s.category)).toContain("Data");
    expect(doc.skills.flatMap((s) => s.items)).toContain("Teamwork");
    expect(doc.contact).toBe("lucia@example.com | Seville, Spain");
    expect(doc.education[0].institution).toBe("IES Sur");
  });
  it("conserva la traducción al recargar, editar, ajustar y descargar, sin repetirla", async () => {
    const first = await gen({ language: "en" });
    const calls = translations();
    const content = structuredClone(first.content) as CvContent;
    content.skills = content.skills.map((s) => ({ ...s, items: s.items.filter((i) => i !== "Teamwork") }));
    content.labels = { Desarrolladora: "CEO" };
    const edited = await run({ action: "edit", kind: "cv", parentId: first.id, content });
    const adjusted = await run({ action: "adjust", kind: "cv", parentId: edited.id, instruction: "Más corto" });
    for (const doc of [edited, adjusted, (await getStudio(repo, "j1")).versions[0], await loadPrintable(repo, adjusted.id)]) {
      const cv = doc.content as CvContent;
      expect(cv.experience[0].role).toBe("Developer");
      expect(cv.skills.at(-1)!.items).toEqual(["Artificial Intelligence"]);
    }
    expect(translations()).toBe(calls);
  });
  it("no toma por carencia una habilidad traducida", async () => {
    repo.jobs[0].tech = ["Artificial Intelligence"];
    answer({ ...ai, summary: "Artificial Intelligence student", skills: ["Artificial Intelligence"], missing_skills: [] });
    const doc = await gen({ language: "en" });
    expect(doc.missing_skills).toEqual([]);
    expect(doc.claims).toEqual([]);
  });
  it("traduce el contacto de la carta", async () => {
    answer({ paragraphs: ["Hello."], missing_skills: [] });
    const letter = await run({ action: "generate", kind: "cover_letter", language: "en" });
    expect((await loadPrintable(repo, letter.id)).base.contact).toBe("lucia@example.com | Seville, Spain");
  });
  it("en español no traduce nada", async () => {
    const doc = await gen();
    expect(translations()).toBe(0);
    expect((doc.content as CvContent).experience[0].role).toBe("Desarrolladora");
  });
  it("completa la traducción al ajustar una versión antigua", async () => {
    const first = await gen({ language: "en" });
    repo.docs[0].content = { ...structuredClone(repo.bases[0].content) };
    const doc = await run({ action: "adjust", kind: "cv", parentId: first.id, instruction: "Más corto" });
    expect((doc.content as CvContent).experience[0].role).toBe("Developer");
  });
  it("no deja descargar una versión antigua a medio traducir y la completa sin tocar el texto", async () => {
    const first = await gen({ language: "en" });
    expect(first.untranslated).toBe(false);
    const old = { ...structuredClone(repo.bases[0].content), summary: "My own summary" };
    repo.docs[0].content = old;
    expect((await getStudio(repo, "j1")).versions[0].untranslated).toBe(true);
    await expect(loadPrintable(repo, first.id)).rejects.toMatchObject({ status: 409, code: "translation_pending" });
    const doc = await run({ action: "translate", kind: "cv", parentId: first.id });
    const cv = doc.content as CvContent;
    expect(doc).toMatchObject({ version: 2, untranslated: false, language: "en" });
    expect(cv.summary).toBe("My own summary");
    expect(cv.experience[0].role).toBe("Developer");
    expect(cv.experience[1].bullets).toEqual(["User support"]);
    await expect(loadPrintable(repo, doc.id)).resolves.toBeTruthy();
  });
  it("detecta lo que se añade después al CV base", async () => {
    await gen({ language: "en" });
    repo.bases[0].content.experience[1].role = "Ayudante";
    expect((await getStudio(repo, "j1")).versions[0].untranslated).toBe(true);
  });
  it("al generar de nuevo vuelve a intentar lo que quedó sin traducir", async () => {
    delete EN.Becaria;
    await gen({ language: "en" });
    EN.Becaria = "Intern";
    expect(((await gen({ language: "en" })).content as CvContent).experience[1].role).toBe("Intern");
  });
});
