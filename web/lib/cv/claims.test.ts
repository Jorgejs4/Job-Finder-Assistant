import { describe, expect, it } from "vitest";
import { findCvClaims, findLetterClaims } from "./claims";
import { sampleBase } from "./fixtures";

const base = (summary: string) => ({ ...sampleBase, summary });
const check = (text: string, b = sampleBase, facts: string[] = [], tech: string[] = []) =>
  findCvClaims({ ...sampleBase, summary: text }, b, facts, tech);
const numbers = (text: string, b = sampleBase, facts: string[] = []) =>
  check(text, b, facts).filter((c) => c.kind === "number").map((c) => c.value);
const techs = (text: string, tech: string[]) =>
  check(text, sampleBase, [], tech).filter((c) => c.kind === "technology").map((c) => c.value);

describe("cifras", () => {
  it("ignora cómo está escrita una cifra", () => {
    expect(numbers("Reduje un 30 %", base("Reduje un 30%"))).toEqual([]);
    expect(numbers("1.000 usuarios", base("1,000 usuarios"))).toEqual([]);
    expect(numbers("1 000 usuarios", base("1000 usuarios"))).toEqual([]);
  });
  it("marca cifras sin respaldo", () => {
    expect(numbers("Reduje un 30%", base("Reduje tiempos"))).toEqual(["30%"]);
    expect(numbers("Reduje un 30%", base("Atendí a 30 usuarios"))).toEqual(["30%"]);
    expect(numbers("Mejora de 1,5 segundos")).toEqual(["1,5"]);
    expect(numbers("Atendí 500K usuarios")).toEqual(["500K"]);
  });
  it("admite hechos confirmados", () => {
    expect(numbers("Mejoré un 25%", base(""), ["Mejoré un 25%"])).toEqual([]);
  });
  it("no confunde nombres de tecnología con cifras", () => {
    expect(numbers("Uso de OAuth2 y S3")).toEqual([]);
  });
  it("indica el campo exacto y no revisa los hechos fijos", () => {
    const cv = structuredClone(sampleBase);
    cv.experience[0].bullets[1] = "Reduje tiempos un 40%";
    cv.projects[0].description = "Usada por 90 personas";
    expect(findCvClaims(cv, sampleBase, [], []).map((c) => c.path)).toEqual(["experience.e1.bullets.1", "projects.p1.description"]);
  });
});

describe("tecnologías", () => {
  it("respeta los límites de palabra", () => {
    expect(techs("Trabajo en Cloud", ["C"])).toEqual([]);
    expect(techs("Programo en C++", ["C"])).toEqual([]);
    expect(techs("Programo en C++ y .NET.", ["C++", ".NET"])).toEqual(["C++", ".NET"]);
    expect(techs("Uso JavaScript", ["Java"])).toEqual([]);
    expect(techs("Quiero go home", ["Go"])).toEqual([]);
  });
  it("no marca las que están en el CV", () => {
    expect(techs("APIs con python y FastAPI", ["Python", "FastAPI"])).toEqual([]);
  });
});

describe("carta", () => {
  it("admite cifras de la oferta, pero el CV no", () => {
    const text = "Me interesa vuestro equipo de 40 personas";
    expect(findLetterClaims({ paragraphs: [text] }, sampleBase, [], [], "Somos 40 personas")).toEqual([]);
    expect(numbers(text)).toEqual(["40"]);
  });
  it("admite tecnologías presentadas como carencia", () => {
    const run = (p: string) => findLetterClaims({ paragraphs: [p] }, sampleBase, [], ["Kubernetes"], "").map((c) => c.value);
    expect(run("No tengo experiencia con Kubernetes, pero quiero aprender.")).toEqual([]);
    expect(run("Domino Kubernetes.")).toEqual(["Kubernetes"]);
  });
});
