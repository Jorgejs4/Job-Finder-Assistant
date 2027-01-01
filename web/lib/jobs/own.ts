/** Ofertas que encuentras tú y pegas en la web. */
import { z } from "zod";
import { MIN_OFFER_TEXT } from "../cv/service";
import { OWN_SOURCE } from "./types";

const line = z.string().trim().max(200).default("");
const schema = z.object({
  title: line.pipe(z.string().min(1, "Escribe el puesto.")),
  company: line,
  location: line,
  link: z.string().trim().max(2000).default("").refine((link) => !link || (/^https?:\/\//i.test(link) && URL.canParse(link)), "El enlace debe empezar por http:// o https://"),
  description: z.string().trim().min(MIN_OFFER_TEXT, `Pega la descripción completa (al menos ${MIN_OFFER_TEXT} letras).`).max(20000, "La descripción es demasiado larga."),
});

/** El enlace tal como lo guarda el buscador (`_canonical_url`), para reconocer la oferta si también la encuentra. */
export function canonicalUrl(link: string): string {
  const url = new URL(link);
  for (const key of [...url.searchParams.keys()]) if (/^(utm_|ref|src)/i.test(key)) url.searchParams.delete(key);
  const query = url.searchParams.toString();
  return `${url.protocol}//${url.hostname}${url.pathname.replace(/\/+$/, "")}${query ? `?${query}` : ""}`;
}

/** La fila que se guarda, o el mensaje de lo que falta. Entra como «Interesado»: así ninguna regla automática la archiva. */
export function ownOffer(input: unknown, now = new Date()) {
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0].code === "invalid_type" ? "Petición no válida." : parsed.error.issues[0].message };
  const { link, ...fields } = parsed.data;
  const url = link ? canonicalUrl(link) : `propia:${crypto.randomUUID()}`;
  return { row: { ...fields, canonical_url: url, source: OWN_SOURCE, source_job_id: url, status: "Interesado", last_seen_at: now.toISOString() } };
}
