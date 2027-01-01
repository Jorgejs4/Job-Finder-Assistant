import { normalize } from "./query";
import type { Job, Status } from "./types";

/** Lo que se lee de un correo. */
export type Mail = { id: string; from: string; subject: string; date: number; text: string };
/** Un correo de una empresa y la fase que parece anunciar; null si las reglas no la reconocen. */
export type Reply = { job: Job; mail: Mail; status: Status | null };

/** Fases a las que puede pasar cada candidatura: nunca hacia atrás. */
export const NEXT: Partial<Record<Status, Status[]>> = { Aplicado: ["Rechazado", "Entrevista", "Oferta"], Entrevista: ["Rechazado", "Oferta"] };

/** Nombre de la empresa como aparecería en un correo, sin la forma jurídica; vacío si es demasiado corto para buscarlo. */
export function companyKey(company: string): string {
  const name = normalize(company).replace(/["()]/g, " ").replace(/,? +(s\.? ?l\.? ?u?|s\.? ?a\.? ?u?|inc|llc|ltd|gmbh|b\.?v)\.?\s*$/, "").replace(/\s+/g, " ").trim();
  return name.length >= 3 ? name : "";
}

export const waitingReply = (jobs: Job[]) => jobs.filter((job) => !job.archived && NEXT[job.status] && companyKey(job.company));

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Si el correo nombra a la empresa. Solo estos se enseñan. */
export function mentions(job: Job, mail: Mail): boolean {
  const name = companyKey(job.company), word = new RegExp(`(^|[^a-z0-9])${escaped(name)}($|[^a-z0-9])`), joined = name.replace(/ /g, "");
  // En el remitente el nombre suele ir pegado al dominio: «rrhh@acmelabs.com».
  return word.test(normalize(`${mail.from} ${mail.subject} ${mail.text}`)) || (joined.length >= 5 && normalize(mail.from).includes(joined));
}

const REJECTED = /lamentamos|por desgracia|lamentablemente|desestimad|no (has|ha|hemos) (sido )?(te )?(seleccionad|superad)|no se (ajusta|adapta)|(continuar|seguir|avanzar|optado|preferido)\w*.{0,25}\b(otr[oa]s?|perfiles)\b|no (vamos a )?(continuar|seguir|avanzar)\w*.{0,30}(contigo|(tu|su) (candidatura|perfil|solicitud))|(candidatura|perfil|solicitud).{0,30}(descartad|no ha sido seleccionad)|(vacante|puesto|posicion) (ya )?(ha sido |se ha )?cubiert|hemos cubierto|unfortunately|not (be )?(moving|proceeding) forward|(move|proceed|pursue)\w* .{0,15}other|position has been filled|not been selected|we regret/;
const OFFERED = /carta (de )?oferta|(nos complace|queremos|nos gustaria|encantados de) (ofrecerte|hacerte una oferta|ofrecerle|hacerle una oferta)|(has|ha) sido seleccionad|el puesto es tuyo|contrato .{0,30}firm|(pleased|delighted|happy|excited) to offer|offer letter/;
/** Hablar de una entrevista no basta: tienen que pedirte o darte cita. */
const ASK = /concertar|agendar|programar|reservar?|convoc\w+|invit\w+|disponibilidad|disponible|available|availability|schedule|pick|book|te viene bien|te vendria bien|gustaria|queremos|enviad\w+|enviamos|complete|realiz\w+/;
const MEETING = /entrevista|interview|llamada|\bcall\b|\bchat\b|videollamada|teams|zoom|meet\b|telefono|reunion|calendario|time slot|prueba tecnica|assessment|conocerte|hablar/;
const DIRECT = /te convocamos|queremos conocerte|cuando te (viene|vendria) bien|que dia te viene|tienes disponibilidad/;
/** «Si tu perfil encaja, te llamaremos para una entrevista» es un acuse de recibo, no una citación. */
const CONDITIONAL = /\bsi (tu|su|encaj|result|eres|es|cumpl|pasas|avanz)|en caso de|\bif (your|you are|you're|we|there)|should (your|you)/;

/** Fase que anuncia un correo según frases habituales; null si no reconoce ninguna. */
export function mailStatus(subject: string, text: string): Status | null {
  const sentences = normalize(`${subject}. ${text}`).split(/[.!?\n]+/);
  if (sentences.some((s) => REJECTED.test(s))) return "Rechazado";
  const firm = sentences.filter((s) => !CONDITIONAL.test(s));
  if (firm.some((s) => OFFERED.test(s))) return "Oferta";
  return firm.some((s) => DIRECT.test(s) || (ASK.test(s) && MEETING.test(s))) ? "Entrevista" : null;
}

/** Los últimos correos de la empresa, los reconocidos primero. Se enseñan todos: lo que las reglas no entienden lo decides tú. */
export function repliesFor(job: Job, mails: Mail[]): Reply[] {
  return mails.filter((mail) => mentions(job, mail)).sort((a, b) => b.date - a.date).slice(0, 3).map((mail) => {
    const status = mailStatus(mail.subject, mail.text);
    return { job, mail, status: status && NEXT[job.status]?.includes(status) ? status : null };
  }).sort((a, b) => Number(!a.status) - Number(!b.status));
}
