import type { BaseCv } from "./types";

/** Datos ficticios para las pruebas. */
export const sampleBase: BaseCv = {
  name: "Lucía Muñoz",
  contact: "lucia@example.com | Sevilla",
  summary: "Desarrolladora backend con Python.",
  experience: [
    { id: "e1", role: "Desarrolladora", company: "Acme", period: "2022 - 2024", bullets: ["Desarrollo de APIs en Python", "Reduje tiempos"] },
    { id: "e2", role: "Becaria", company: "Beta", period: "2021", bullets: ["Soporte a usuarios"] },
  ],
  education: [{ id: "d1", degree: "CFGS ASIR", institution: "IES Sur", year: "2021" }],
  skills: [
    { category: "Backend", items: ["Python", "FastAPI"] },
    { category: "Datos", items: ["PostgreSQL"] },
  ],
  projects: [{ id: "p1", name: "Tienda", description: "Tienda web con React" }],
};
