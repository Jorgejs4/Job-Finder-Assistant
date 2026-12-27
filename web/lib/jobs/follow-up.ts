import type { Status } from "./types";

type Change = { status?: Status; interview_at?: string | null; followed?: true };

/** Lo que se anota en una candidatura al cambiarla. Una fase nueva empieza a contar de cero. */
export function applicationEntry({ status, interview_at, followed }: Change, now = new Date().toISOString()) {
  return {
    ...(followed && { followed_at: now }),
    ...(status !== undefined && { since: status === "Nuevo" ? null : now, followed_at: null }),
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
