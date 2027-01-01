import type { BaseCv } from "./types";

/** Revisión general del CV con reglas fijas: sin IA y sin inventar nada. */
export function reviewCv(cv: BaseCv): string[] {
  const bullets = cv.experience.flatMap((e) => e.bullets).filter((b) => b.trim());
  const skills = cv.skills.flatMap((g) => g.items.map((s) => s.trim().toLowerCase()));
  const roles = (list: BaseCv["experience"]) => list.map((e) => e.role).join(", ");
  const undated = cv.experience.filter((e) => !e.period.trim()), empty = cv.experience.filter((e) => !e.bullets.some((b) => b.trim()));
  const repeated = [...new Set(skills.filter((s, i) => s && skills.indexOf(s) !== i))];
  const long = bullets.filter((b) => b.length > 200).length;
  const size = cv.summary.trim().length;
  return [
    !/\S+@\S+\.\S+/.test(cv.contact) && "Falta un correo en el contacto.",
    !/\d(?:[\s.-]?\d){8}/.test(cv.contact) && "Falta un teléfono en el contacto.",
    !size ? "Falta el resumen: 2 a 4 frases sobre lo que haces." : size < 100 ? "El resumen es muy corto: cuenta en 2 a 4 frases lo que haces." : size > 600 && "El resumen pasa de 600 caracteres: acórtalo.",
    !cv.experience.length && !cv.projects.length && "Falta experiencia o algún proyecto.",
    empty.length > 0 && `Experiencia sin tareas: ${roles(empty)}.`,
    undated.length > 0 && `Experiencia sin fechas: ${roles(undated)}.`,
    bullets.length > 0 && !bullets.some((b) => /\d/.test(b)) && "Ninguna tarea tiene una cifra: añade alguna que sea real (cuánto, cuántos, en cuánto tiempo).",
    long > 0 && `${long === 1 ? "1 tarea tiene" : `${long} tareas tienen`} más de 200 caracteres: pártelas o acórtalas.`,
    !skills.length && "Faltan las habilidades.",
    repeated.length > 0 && `Habilidades repetidas: ${repeated.join(", ")}.`,
    !cv.education.length && "Falta la formación.",
  ].filter((tip): tip is string => !!tip);
}
