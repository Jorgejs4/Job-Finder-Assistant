import { normalize } from "./query";
import type { Job, Status } from "./types";

/** Lo que se lee de un correo. */
export type Mail = { id: string; from: string; subject: string; date: number; text: string };
export type Proposal = { job: Job; status: Status; mail: Mail };

/** Fases a las que puede pasar cada candidatura: nunca hacia atrás. */
const NEXT: Partial<Record<Status, Status[]>> = { Aplicado: ["Rechazado", "Entrevista", "Oferta"], Entrevista: ["Rechazado", "Oferta"] };

/** Nombre de la empresa como aparecería en un correo, sin la forma jurídica; vacío si es demasiado corto para buscarlo. */
export function companyKey(company: string): string {
  const name = normalize(company).replace(/["()]/g, " ").replace(/,? +(s\.? ?l\.? ?u?|s\.? ?a\.? ?u?|inc|llc|ltd|gmbh|b\.?v)\.?\s*$/, "").replace(/\s+/g, " ").trim();
  return name.length >= 3 ? name : "";
}

export const waitingReply = (jobs: Job[]) => jobs.filter((job) => !job.archived && NEXT[job.status] && companyKey(job.company));

/** Correos que se clasifican como mucho en una búsqueda. */
export const MAX_MAILS = 30;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Si el correo nombra a la empresa. Solo estos salen del navegador. */
export function mentions(job: Job, mail: Mail): boolean {
  const name = companyKey(job.company), word = new RegExp(`(^|[^a-z0-9])${escaped(name)}($|[^a-z0-9])`), joined = name.replace(/ /g, "");
  // En el remitente el nombre suele ir pegado al dominio: «rrhh@acmelabs.com».
  return word.test(normalize(`${mail.from} ${mail.subject} ${mail.text}`)) || (joined.length >= 5 && normalize(mail.from).includes(joined));
}

const redact = (text: string) => text.replace(/[^\s<>"]+@([^\s<>"]+)/g, "@$1").replace(/\+?\d[\d ().-]{7,}\d/g, "[número]");

/** Lo imprescindible para que la IA sepa qué anuncia: sin direcciones completas ni teléfonos y recortado. */
export const toSend = (job: Job, mail: Mail) => ({
  id: `${job.id}:${mail.id}`, company: job.company.slice(0, 200), title: job.title.slice(0, 200),
  from: redact(mail.from).slice(0, 200), subject: redact(mail.subject).slice(0, 300), text: redact(mail.text).slice(0, 1500),
});

/** El correo más reciente que anuncia un cambio posible para la candidatura. `statuses` es lo que ha dicho la IA de cada uno. */
export function propose(job: Job, mails: Mail[], statuses: Record<string, Status | null>): Proposal | null {
  for (const mail of [...mails].sort((a, b) => b.date - a.date)) {
    const status = statuses[`${job.id}:${mail.id}`];
    if (status && NEXT[job.status]?.includes(status)) return { job, status, mail };
  }
  return null;
}
