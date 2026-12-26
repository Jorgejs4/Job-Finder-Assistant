import { describe, expect, it, vi } from "vitest";
import { sampleBase } from "./fixtures";
import type { Generate } from "./gemini";
import { fixedTexts, pendingTexts, translate } from "./translate";

const answer = (texts: string[]) => vi.fn(async () => ({ items: texts.map((text, i) => ({ id: String(i), text })) })) as unknown as Generate;

describe("translate", () => {
  it("descarta traducciones que cambian cifras, correos o enlaces", async () => {
    const texts = ["2022 - Actualidad", "Inglés (C1)", "ana@x.com | Sevilla", "Trabajo en equipo"];
    const labels = await translate(answer(["2021 - Present", "English (C1)", "otra@x.com | Seville", "Teamwork"]), texts, {});
    expect(labels).toEqual({ [texts[0]]: texts[0], "Inglés (C1)": "English (C1)", [texts[2]]: texts[2], "Trabajo en equipo": "Teamwork" });
    expect(pendingTexts(texts, labels)).toEqual([]);
  });
  it("no pide lo que ya está traducido ni lo que no tiene palabras", async () => {
    const generate = answer([]);
    expect(await translate(generate, ["Idiomas", "2020-2022"], { Idiomas: "Languages" })).toEqual({ Idiomas: "Languages" });
    expect(generate).not.toHaveBeenCalled();
  });
  it("ignora identificadores desconocidos y textos vacíos o demasiado largos", async () => {
    const generate = vi.fn(async () => ({ items: [{ id: "9", text: "x" }, { id: "0", text: " " }, { id: "1", text: "a".repeat(101) }] })) as unknown as Generate;
    expect(await translate(generate, ["Becaria", "Datos"], {})).toEqual({ Becaria: "Becaria", Datos: "Datos" });
  });
  it("no traduce nombres propios", () => {
    const texts = fixedTexts(sampleBase);
    expect(texts).toEqual(expect.arrayContaining(["Becaria", "CFGS ASIR", "Datos", "PostgreSQL", "Tienda", sampleBase.contact]));
    for (const name of ["Lucía Muñoz", "Acme", "IES Sur"]) expect(texts).not.toContain(name);
  });
});
