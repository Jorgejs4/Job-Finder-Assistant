import { normalize } from "./query";
import type { Job, Status } from "./types";

/** Lo que se lee de un correo. */
export type Mail = { id: string; from: string; subject: string; date: number; text: string };
export type Proposal = { job: Job; status: Status; mail: Mail };

/** Fases a las que puede pasar cada candidatura: nunca hacia atrás. */
const NEXT: Partial<Record<Status, Status[]>> = { Aplicado: ["Rechazado", "Entrevista", "Oferta"], Entrevista: ["Rechazado", "Oferta"] };

const REJECTED = /lamentamos|por desgracia|lamentablemente|no (has|ha|hemos) (sido )?(te )?seleccionad|(continuar|seguir|avanzar)\w* (adelante )?con otr[oa]s|no (vamos a )?(continuar|seguir|avanzar)\w*.{0,30}(tu|su) (candidatura|perfil|solicitud)|(candidatura|perfil|solicitud).{0,30}(descartad|no ha sido seleccionad)|unfortunately|not (be )?(moving|proceeding) forward|(move|proceed)\w* (forward )?with other|not been selected|we regret/;
const OFFERED = /carta (de )?oferta|(nos complace|queremos|nos gustaria) (ofrecerte|hacerte una oferta|ofrecerle|hacerle una oferta)|pleased to offer you|offer letter/;
const INTERVIEW = /entrevista|interview|(agendar|concertar|programar) una (llamada|reunion|videollamada)|tu disponibilidad|su disponibilidad|schedule (a|an) (call|meeting|chat)|your availability/;
/** «Si tu perfil encaja, te llamaremos para una entrevista» es un acuse de recibo, no una citación. */
const CONDITIONAL = /\bsi (tu|su|encaj|result|eres|es|cumpl|pasas|avanz)|en caso de|\bif (your|you are|you're|we|there)|should (your|you)/;

/** Fase que anuncia un correo; null si no anuncia ninguna. */
export function mailStatus(subject: string, text: string): Status | null {
  const sentences = normalize(`${subject}. ${text}`).split(/[.!?\n]+/);
  if (sentences.some((s) => REJECTED.test(s))) return "Rechazado";
  const firm = sentences.filter((s) => !CONDITIONAL.test(s));
  if (firm.some((s) => OFFERED.test(s))) return "Oferta";
  return firm.some((s) => INTERVIEW.test(s)) ? "Entrevista" : null;
}

/** Nombre de la empresa como aparecería en un correo, sin la forma jurídica; vacío si es demasiado corto para buscarlo. */
export function companyKey(company: string): string {
  const name = normalize(company).replace(/["()]/g, " ").replace(/,? +(s\.? ?l\.? ?u?|s\.? ?a\.? ?u?|inc|llc|ltd|gmbh|b\.?v)\.?\s*$/, "").replace(/\s+/g, " ").trim();
  return name.length >= 3 ? name : "";
}

export const waitingReply = (jobs: Job[]) => jobs.filter((job) => !job.archived && NEXT[job.status] && companyKey(job.company));

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** El correo más reciente de esa empresa que anuncia un cambio posible para la candidatura. */
export function propose(job: Job, mails: Mail[]): Proposal | null {
  const name = companyKey(job.company), word = new RegExp(`(^|[^a-z0-9])${escaped(name)}($|[^a-z0-9])`), joined = name.replace(/ /g, "");
  for (const mail of [...mails].sort((a, b) => b.date - a.date)) {
    // En el remitente el nombre suele ir pegado al dominio: «rrhh@acmelabs.com».
    const about = word.test(normalize(`${mail.from} ${mail.subject} ${mail.text}`)) || (joined.length >= 5 && normalize(mail.from).includes(joined));
    const status = about ? mailStatus(mail.subject, mail.text) : null;
    if (status && NEXT[job.status]?.includes(status)) return { job, status, mail };
  }
  return null;
}
