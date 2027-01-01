import { CHECKED_SOURCES } from "./availability";
import { normalize } from "./query";

/** Fases de una candidatura, en orden. «Nuevo» significa que aún no has decidido nada. */
export const STATUSES = ["Nuevo", "Interesado", "Aplicado", "Entrevista", "Oferta", "Rechazado"] as const;
export type Status = (typeof STATUSES)[number];
export const isStatus = (value: unknown): value is Status => STATUSES.includes(value as Status);

/** Fuente de las que pegas tú. Igual que OWN_SOURCE en worker/availability.py: no salen en ninguna búsqueda, así que no caducan. */
export const OWN_SOURCE = "Añadida por ti";

/** Lo mínimo de cada oferta para filtrar, ordenar y contar sin volver al servidor. */
export type Job = {
  id: string; title: string; company: string; location: string; source: string; status: Status; archived: boolean; archiveReason: string;
  createdAt: string; score: number | null; mode: string; salary: number; /** Tope si la oferta da un rango; si no, 0. */ salaryMax: number; salaryEstimated: boolean; /** Por hora y su equivalente al año; vacío si no paga por hora. */ hourly: string; tech: string[];
  /** Años que pide la oferta; null si no lo dice. */
  experience: number | null; closed: boolean; lastSeen: string; internship: boolean;
  /** Puntos que pierde por parecerse a una que descartaste; `score` ya los lleva restados. */
  drop?: { points: number; like: string; reason: string };
};

export const SLIM_COLUMNS = [
  "id,title,company,location,source,status,archived,archive_reason,created_at,salary_min,salary_max,is_remote,sync_status,last_seen_at",
  "score:analysis->match_score", "mode:analysis->>work_mode", "salary:analysis->>salary", "estimated:analysis->>estimated_salary",
  "is_estimate:analysis->salary_is_estimate", "tech:analysis->tech_stack", "years:analysis->required_experience", "stated_years:raw_data->required_years", "hourly:analysis->hourly_pay", "shown_hourly:raw_data->shown_hourly_pay",
].join(",");

/** Lo dice el título. La descripción no sirve: muchas ofertas normales hablan de buenas prácticas o de convenios. */
export const isInternship = (title: unknown) => /\b(?<!buenas )practicas\b|\bbeca\b|\bbecari[oa]s?\b|\bpracticantes?\b|\binterns?\b|\binternships?\b|\btrainees?\b/.test(normalize(String(title || "")));

/** «38000», «38.000 €», «38.000 - 45.000 €» o «38k» → 38000. Lo que no parece un sueldo anual se ignora. */
export function parseSalary(value: unknown): number {
  const match = /(\d[\d.,\s]*)\s*(k)?/i.exec(String(value ?? ""));
  if (!match) return 0;
  const digits = match[1].trim().replace(/[.,]\d{1,2}$/, "").replace(/\D/g, "");
  const amount = Number(digits) * (match[2] ? 1000 : 1);
  return amount >= 5000 && amount <= 1_000_000 ? amount : 0;
}

const rate = (value: number) => value.toLocaleString("es-ES", { minimumFractionDigits: Number.isInteger(value) ? 0 : 2, maximumFractionDigits: 2 });
const YEAR_HOURS = 2080; // Jornada completa: igual que PER_YEAR["hourly"] del buscador.
/** El sueldo por hora que guarda el buscador y lo que sería al año: «15–30 €/h (≈ 31.200–62.400 €/año a jornada completa)». */
export function hourlyText(pay: unknown): string {
  const { min, max, currency } = (pay || {}) as { min?: unknown; max?: unknown; currency?: unknown };
  if (typeof max !== "number" || typeof currency !== "string") return "";
  const amount = (hours: number, show: (value: number) => string) => typeof min !== "number" ? `hasta ${show(max * hours)}` : min < max ? `${show(min * hours)}–${show(max * hours)}` : show(max * hours);
  return `${amount(1, rate)} ${currency}/h (≈ ${amount(YEAR_HOURS, (value) => Math.round(value).toLocaleString("es-ES"))} ${currency}/año a jornada completa)`;
}

export const euros = (value: number) => `${value.toLocaleString("es-ES")} €`;
/** El sueldo de la oferta en una línea. */
export function payText(job: Pick<Job, "salary" | "salaryMax" | "salaryEstimated" | "hourly">, full = false): string {
  if (job.hourly) return job.hourly;
  if (!(job.salary > 0)) return "";
  return full ? `${euros(job.salary)}${job.salaryMax ? ` – ${euros(job.salaryMax)}` : ""}${job.salaryEstimated ? " (estimado por la IA)" : ""}` : `${job.salaryEstimated ? "≈ " : ""}${euros(job.salary)}`;
}

/** Modalidad que dice la ubicación («Remoto (Chile)», «Sevilla (Híbrido)»); vacía si solo nombra un lugar. */
export function statedMode(location: string | null): "Remoto" | "Híbrido" | "Presencial" | "" {
  const text = normalize(location || "");
  if (/hibrid|hybrid|semipresencial|\b\d{1,2} ?% (en )?remot/.test(text)) return "Híbrido";
  if (/\bremot|teletrabaj|a distancia|home ?office|\bwfh\b|anywhere|worldwide/.test(text)) return "Remoto";
  return /\bpresencial/.test(text) ? "Presencial" : "";
}

/** Lo que dice el portal manda sobre la IA, que solo lee el título y la descripción. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function jobMode(row: any): string {
  const stated = statedMode(row.location), source = String(row.source || "");
  if (stated) return stated;
  // JobSpy marca como remota cualquier oferta que mencione el teletrabajo: solo vale si no hay nada mejor.
  if (source === "Remotive" || (row.is_remote && !source.startsWith("JobSpy"))) return "Remoto";
  return row.mode || (row.is_remote ? "Remoto" : "");
}

// «Interesante» y «Descartado» son nombres que usaba la web anterior.
const RENAMED: Record<string, Status> = { Interesante: "Interesado", Revisado: "Nuevo", Descartado: "Rechazado" };

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function toJob(row: any): Job {
  // El sueldo que publica el portal manda sobre el que leyó la IA.
  const stated = parseSalary(row.salary_min), direct = stated || parseSalary(row.salary), top = parseSalary(row.salary_max);
  return {
    id: row.id, title: row.title || "Sin título", company: row.company || "", location: row.location || "", source: cleanSource(row.source),
    status: isStatus(row.status) ? row.status : RENAMED[row.status] || "Nuevo",
    archived: row.archived === true, archiveReason: row.archive_reason || "", createdAt: row.created_at || "",
    score: typeof row.score === "number" ? row.score : null,
    mode: jobMode(row),
    salary: direct || parseSalary(row.estimated),
    salaryMax: stated && top > stated ? top : 0,
    salaryEstimated: stated ? false : direct ? row.is_estimate === true : true,
    hourly: hourlyText(row.hourly || row.shown_hourly),
    tech: Array.isArray(row.tech) ? row.tech.map(String) : [],
    experience: [row.years, row.stated_years].find((value) => typeof value === "number" && value >= 0) ?? null,
    internship: isInternship(row.title),
    closed: isClosed(row.sync_status), // Donde no se puede abrir la oferta, dejar de salir en el buscador es la única señal de que se cerró.
    lastSeen: row.source === OWN_SOURCE ? new Date().toISOString() : row.sync_status === "missing" && !CHECKED_SOURCES.includes(cleanSource(row.source)) ? "" : row.last_seen_at || "",
  };
}

export const isClosed = (syncStatus: unknown) => syncStatus === "closed" || syncStatus === "invalidated_by_user";

/** «JobSpy/indeed» e «Indeed» son el mismo portal para quien busca. */
function cleanSource(source: unknown): string {
  const name = String(source || "Otros").split("/").pop()!.trim();
  return name.toLowerCase() === "linkedin" ? "LinkedIn" : name.charAt(0).toUpperCase() + name.slice(1);
}
