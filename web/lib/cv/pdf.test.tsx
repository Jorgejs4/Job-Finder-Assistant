import { extractText, getDocumentProxy } from "unpdf";
import { describe, expect, it } from "vitest";
import { sampleBase } from "./fixtures";
import { pdfFileName, renderCvPdf, renderLetterPdf } from "./pdf";

const read = async (pdf: Buffer) => {
  const { text, totalPages } = await extractText(await getDocumentProxy(new Uint8Array(pdf)), { mergePages: true });
  return { text: text.replace(/\s+/g, " "), totalPages };
};

describe("PDF", () => {
  it("contiene texto con acentos y funciona sin foto", async () => {
    const { text, totalPages } = await read(await renderCvPdf(sampleBase, "es", null));
    expect(text).toContain("Lucía Muñoz");
    expect(text).toMatch(/Formación/i);
    expect(text).toContain("PostgreSQL");
    expect(totalPages).toBe(1);
  });
  it("usa títulos en inglés", async () => {
    expect((await read(await renderCvPdf(sampleBase, "en", null))).text).toMatch(/Work Experience/i);
  });
  it("incluye todo un CV largo", async () => {
    const experience = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, role: `Puesto ${i}`, company: "Empresa", period: "2020", bullets: Array(5).fill("Tarea descrita con bastante detalle para ocupar una línea completa del documento") }));
    const { text, totalPages } = await read(await renderCvPdf({ ...sampleBase, experience }, "es", null));
    expect(totalPages).toBeGreaterThan(1);
    expect(text).toContain("Puesto 11");
    expect(text).toContain("Tienda web con React");
  });
  it("admite nombres muy largos y caracteres del este de Europa", async () => {
    const name = "María de los Ángeles Fernández-Łukaszewicz de la Santísima Trinidad y Rodríguez";
    expect((await read(await renderCvPdf({ ...sampleBase, name }, "es", null))).text).toContain("Łukaszewicz");
  });
  it("crea la carta", async () => {
    const job = { id: "j", title: "Backend", company: "Peña & Hijos", description: "", tech: [] };
    const { text } = await read(await renderLetterPdf({ paragraphs: ["Primer párrafo.", "Segundo."] }, sampleBase, job, "es"));
    for (const part of ["Lucía Muñoz", "Peña & Hijos", "Primer párrafo.", "Atentamente"]) expect(text).toContain(part);
  });
  it("sanea el nombre del archivo", () => {
    expect(pdfFileName("cv", 'Peña/"X"\r\n')).toBe("CV-Pena-X.pdf");
    expect(pdfFileName("cover_letter", "株式会社")).toBe("Carta-oferta.pdf");
  });
});

describe("diseños del CV", () => {
  it.each(["clasico", "compacto", "sobrio"] as const)("%s conserva todo el texto", async (design) => {
    const { text } = await read(await renderCvPdf(sampleBase, "es", null, design));
    for (const part of ["Lucía Muñoz", "PostgreSQL", "Tienda web con React"]) expect(text).toContain(part);
  });
  it("el compacto ocupa menos y el sobrio no lleva foto", async () => {
    const experience = Array.from({ length: 12 }, (_, i) => ({ id: `x${i}`, role: `Puesto ${i}`, company: "Empresa", period: "2020", bullets: Array(5).fill("Tarea descrita con bastante detalle para ocupar una línea completa del documento") }));
    const pages = async (design: "clasico" | "compacto") => (await read(await renderCvPdf({ ...sampleBase, experience }, "es", null, design))).totalPages;
    expect(await pages("compacto")).toBeLessThan(await pages("clasico"));
    const photo = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
    expect((await renderCvPdf(sampleBase, "es", photo, "sobrio")).includes("/Subtype /Image")).toBe(false);
    expect((await renderCvPdf(sampleBase, "es", photo, "clasico")).includes("/Subtype /Image")).toBe(true);
  });
});
