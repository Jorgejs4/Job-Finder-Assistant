import { normalize } from "./query";
import { statedMode } from "./types";

/** Mismas reglas que `classify_archive_reason` y `reclassify_work_mode` de config.py. */
const REMOTE = ["remoto", "remote", "teletrabajo", "distancia", "home office", "homeoffice", "work from anywhere", "wfh"];
const REMOTE_PHRASES = ["100% remote", "fully remote", "100% remoto", "position is remote", "puesto remoto", "modalidad remota", "trabajo totalmente remoto", "fully-remote", "all remote"];
const GLOBAL = ["worldwide", "global", "anywhere", "earth", "planet", "latam", "europe", "americas", "emea"];
const HYBRID = ["hibrido", "hybrid", "semipresencial", "% remoto", "% remote"];
const RESTRICTED = ["must reside", "residir en", "reside in", "residents of", "solo para candidatos", "solo para residentes", "only for residents", "only for candidates", "solo locales", "solo local", "localmente", "must be located", "debe residir", "debe estar ubicado", "only available in", "solo disponible en"];
const MIN_SCORE = 10;

export type RuleInput = { id: string; title: string | null; location: string | null; description: string | null; status: string; archived: boolean; archive_reason: string | null; score: number | null; mode: string | null };
export type Change = { id: string; archived: boolean; reason: string | null };

const has = (text: string, words: string[]) => words.some((word) => text.includes(word));

export function workMode(job: Pick<RuleInput, "title" | "location" | "description" | "mode">): "Remoto" | "Híbrido" | "Presencial" {
  const [location, title, description, mode] = [job.location, job.title, job.description, job.mode].map((text) => normalize(text || ""));
  const stated = statedMode(job.location);
  if (stated) return stated;
  if (has(location, GLOBAL)) return "Remoto";
  if (has(title, REMOTE)) return "Remoto";
  if (has(title, HYBRID)) return "Híbrido";
  if (has(description, REMOTE_PHRASES) || has(description, GLOBAL)) return "Remoto";
  if (has(description, HYBRID)) return "Híbrido";
  // La IA dice a veces «Remoto» en ofertas con una ciudad concreta.
  if (/remot|teletrabaj|distancia|home office/.test(mode)) return location.trim().split(/\s+/).length >= 2 ? "Presencial" : "Remoto";
  return /hibrid|hybrid|semipresencial/.test(mode) ? "Híbrido" : "Presencial";
}

export function archiveReason(job: RuleInput, cities: string[]): string | null {
  if (job.score === null) return null;
  const restriction = RESTRICTED.find((word) => normalize(`${job.location || ""} ${job.title || ""} ${job.description || ""}`).includes(word));
  if (restriction) return "Exige residir en una zona concreta";
  if (job.score < MIN_SCORE) return `Encaje inferior al ${MIN_SCORE} %`;
  const mode = workMode(job), location = normalize(job.location || "");
  const targets = cities.map(normalize).filter((city) => city && !has(city, REMOTE));
  if (mode !== "Remoto" && targets.length && !targets.some((city) => location.includes(city))) return `${mode} fuera de tus ubicaciones`;
  return null;
}

/** Lo que archivaste a mano, es de otro sector, solo admite gente de otra zona queda lejos o está repetida no lo decide este filtro. */
const isManual = (reason: string | null) => /manual|otro sector|otra zona|fuera de tu zona|repetida/i.test(reason || "");

/** Qué cambiaría. No toca lo que archivaste a mano ni las ofertas en las que ya has avanzado. */
export function planRefilter(jobs: RuleInput[], cities: string[]): Change[] {
  return jobs.flatMap((job): Change[] => {
    if (job.score === null || (job.archived && isManual(job.archive_reason))) return [];
    if (!job.archived && job.status !== "Nuevo") return [];
    const reason = archiveReason(job, cities);
    if (reason && !job.archived) return [{ id: job.id, archived: true, reason }];
    if (!reason && job.archived) return [{ id: job.id, archived: false, reason: null }];
    return [];
  });
}
