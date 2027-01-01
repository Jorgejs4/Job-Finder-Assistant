import { describe, expect, it } from "vitest";
import { sampleBase } from "./fixtures";
import { reviewCv } from "./review";

const bullet = "Reduje un 30 % el tiempo de carga de la tienda.";
const good = { ...sampleBase, contact: "ana@correo.es · 600 123 123", summary: "Desarrolladora con experiencia en tiendas web. ".repeat(4),
  experience: [{ id: "e", role: "Dev", company: "Acme", period: "2024", bullets: [bullet] }] };

describe("revisión del CV", () => {
  it("un CV completo no tiene avisos", () => expect(reviewCv(good)).toEqual([]));
  it("un CV vacío avisa de lo que falta", () => {
    const tips = reviewCv({ name: "", contact: "", summary: "", experience: [], education: [], skills: [], projects: [] }).join(" ");
    for (const word of ["correo", "teléfono", "resumen", "experiencia", "habilidades", "formación"]) expect(tips).toContain(word);
  });
  it("revisa las tareas, las fechas y las habilidades repetidas", () => {
    const tips = reviewCv({ ...good, summary: "x".repeat(700), skills: [{ category: "a", items: ["SQL"] }, { category: "b", items: ["sql"] }],
      experience: [{ id: "1", role: "Dev", company: "", period: "", bullets: ["Muy larga ".repeat(30)] }, { id: "2", role: "Soporte", company: "", period: "2023", bullets: [] }] }).join(" ");
    for (const part of ["600", "cifra", "más de 200", "sin fechas: Dev", "sin tareas: Soporte", "repetidas: sql"]) expect(tips).toContain(part);
  });
  it("avisa si el resumen es corto o no hay experiencia ni proyectos", () => {
    const tips = reviewCv({ ...good, summary: "Soy dev.", experience: [], projects: [] }).join(" ");
    for (const part of ["muy corto", "experiencia o algún proyecto"]) expect(tips).toContain(part);
  });
});
