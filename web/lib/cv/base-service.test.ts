import { beforeEach, describe, expect, it, vi } from "vitest";
import { importCv, saveDraft, confirmBase, setPhoto } from "./base-service";
import { isAllowedEmail, dailyLimit } from "./access";
import { mergePreferences } from "../preferences";
import { MemoryRepo } from "./memory-repo";
import { sampleBase } from "./fixtures";
import type { ExtractedCv } from "./types";

const { experience, education, projects, ...rest } = sampleBase;
const strip = <T extends { id: string }>(items: T[]) => items.map(({ id: _id, ...item }) => item);
const extracted = { ...rest, experience: strip(experience), education: strip(education), projects: strip(projects) } as ExtractedCv;
const file = (text: string, name = "cv.txt") => ({ name, bytes: new TextEncoder().encode(text) });
const LONG = "Lucía Muñoz. Desarrolladora backend con Python. 2022 - 2024, 2021. ".repeat(3);
let repo: MemoryRepo;
const generate = vi.fn();

beforeEach(() => { repo = new MemoryRepo(); generate.mockReset().mockResolvedValue(structuredClone(extracted)); });

describe("acceso", () => {
  it("cierra el Estudio si no hay lista", () => {
    expect(isAllowedEmail("a@b.c", "")).toBe(false);
    expect(isAllowedEmail(undefined, "a@b.c")).toBe(false);
  });
  it("ignora mayúsculas y espacios", () => expect(isAllowedEmail("Ana@B.c", " x@y.z , ana@b.C ")).toBe(true));
  it("usa 50 si el límite no es válido", () => {
    expect([dailyLimit(undefined), dailyLimit("abc"), dailyLimit("0"), dailyLimit("7")]).toEqual([50, 50, 0, 7]);
  });
});

describe("importCv", () => {
  it("crea un borrador con ids únicos y conserva el confirmado", async () => {
    await importCv(repo, generate, file(LONG), 50);
    await confirmBase(repo);
    await importCv(repo, generate, file(LONG), 50);
    const [confirmed, draft] = [await repo.getBase("confirmed"), await repo.getBase("draft")];
    expect(confirmed && draft).toBeTruthy();
    expect(draft!.content.experience[0].id).not.toBe(confirmed!.content.experience[0].id);
  });
  it("avisa de cifras que no están en el archivo", async () => {
    generate.mockResolvedValue({ ...extracted, summary: "Mejoré un 70%" });
    const { warnings } = await importCv(repo, generate, file(LONG), 50);
    expect(warnings.map((w) => w.value)).toEqual(["70%"]);
  });
  it("rechaza archivos grandes, ilegibles o de otro tipo sin gastar cuota", async () => {
    await expect(importCv(repo, generate, { name: "a.pdf", bytes: new Uint8Array(4 * 1024 * 1024 + 1) }, 50)).rejects.toMatchObject({ status: 413 });
    await expect(importCv(repo, generate, file("   "), 50)).rejects.toMatchObject({ status: 422 });
    await expect(importCv(repo, generate, file("no es un pdf", "a.pdf"), 50)).rejects.toMatchObject({ status: 422 });
    await expect(importCv(repo, generate, file(LONG, "a.exe"), 50)).rejects.toMatchObject({ status: 400 });
    expect(repo.usage).toEqual([]);
  });
  it("respeta el límite diario sin llamar a Gemini", async () => {
    await expect(importCv(repo, generate, file(LONG), 0)).rejects.toMatchObject({ status: 429 });
    expect(generate).not.toHaveBeenCalled();
  });
  it("registra el resultado cuando Gemini falla", async () => {
    generate.mockRejectedValue(new Error("x"));
    await expect(importCv(repo, generate, file(LONG), 50)).rejects.toThrow();
    expect(repo.outcomes).toEqual(["error"]);
  });
});

describe("borrador y foto", () => {
  it("permite escribir el CV a mano y valida", async () => {
    await saveDraft(repo, sampleBase);
    expect((await repo.getBase("draft"))!.content.name).toBe(sampleBase.name);
    await expect(saveDraft(repo, { ...sampleBase, name: "" })).rejects.toMatchObject({ status: 400 });
  });
  it("al editar el confirmado hereda foto y archivo", async () => {
    await saveDraft(repo, sampleBase);
    await setPhoto(repo, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]));
    await confirmBase(repo);
    await saveDraft(repo, { ...sampleBase, summary: "Nuevo" });
    expect((await repo.getBase("draft"))!.photo_path).toBe((await repo.getBase("confirmed"))!.photo_path);
  });
  it("comprueba el contenido de la foto", async () => {
    await saveDraft(repo, sampleBase);
    await expect(setPhoto(repo, new TextEncoder().encode("<svg/>"))).rejects.toMatchObject({ status: 400 });
  });
});

it("mergePreferences conserva lo que no se cambia", () => {
  expect(mergePreferences({ roles: ["a"], workflow: { x: 1 } }, { workflow: { y: 2 } })).toEqual({ roles: ["a"], workflow: { x: 1, y: 2 } });
  expect(mergePreferences(null, { a: [1] })).toEqual({ a: [1] });
});
