import type { Status } from "./types";

/** Fases a las que solo se llega habiendo enviado la solicitud. */
export const isSent = (status: Status) => status === "Aplicado" || status === "Entrevista" || status === "Oferta";

type Change = { status?: Status; interview_at?: string | null; followed?: true };

/** Lo que se anota en una candidatura al cambiarla. Una fase nueva empieza a contar de cero. */
export function applicationEntry({ status, interview_at, followed }: Change, now = new Date().toISOString()) {
  return {
    ...(followed && { followed_at: now }),
    ...(status !== undefined && { since: status === "Nuevo" ? null : now, followed_at: null }),
    // Si se envió: «Rechazado» solo lo conserva, y volver atrás lo borra.
    ...(status !== undefined && status !== "Rechazado" && { applied_at: isSent(status) ? now : null }),
    ...(interview_at !== undefined && { interview_at }),
  };
}

/** Mensaje para preguntar por una candidatura. Solo usa lo que sabemos: el puesto y la empresa. */
export function followUpMessage(title: string, company: string): string {
  return `Hola:

Hace unos días envié mi candidatura para el puesto de ${title}${company ? ` en ${company}` : ""}. Sigo teniendo mucho interés y quería preguntar en qué punto está el proceso.

Si necesitan más información, se la envío sin problema.

Gracias y un saludo.`;
}
