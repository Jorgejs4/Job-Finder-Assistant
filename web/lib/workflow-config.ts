import { z } from "zod";

const words = z.array(z.string().trim().min(1).max(100)).min(1, "Añade al menos un valor").max(20).transform((list) => [...new Set(list)]);

const offerYears = z.number().int().min(0, "La experiencia va de 0 a 20 años").max(20, "La experiencia va de 0 a 20 años").nullable().default(null);

/** Los mismos límites que `utils/workflow_config.py`, que es quien recibe esta configuración. */
export const workflowConfigSchema = z.object({
  locations: words.default(["Remoto"]),
  years_of_experience: z.number().int().min(0).max(60).default(0),
  min_offer_experience: offerYears,
  max_offer_experience: offerYears,
  min_salary: z.number().int().min(0).max(2_000_000).nullable().default(20000),
  max_jobs_per_scraper: z.number().int().min(1).max(2000).default(250),
  use_jobspy: z.boolean().default(true),
  jobspy_sites: words.refine((list) => list.length <= 10, "Máximo 10 portales").default(["indeed"]),
  headless: z.boolean().default(false),
  max_gemini_jobs: z.number().int().min(0).max(2000).default(0),
  schedule_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Usa el formato HH:MM").default("07:00"),
  frequency_hours: z.number().int().min(1).max(168).default(12),
  reanalysis_limit: z.number().int().min(0).max(2000).default(0),
}).refine(({ min_offer_experience: min, max_offer_experience: max }) => min === null || max === null || min <= max, "La experiencia mínima no puede ser mayor que la máxima");
export type WorkflowConfig = z.infer<typeof workflowConfigSchema>;

/** Lo que has guardado que quieres ver. Sin guardar vale el mínimo por defecto del esquema; null es que no quieres mínimo. */
export function savedRange(workflow: Record<string, unknown> | undefined, internships?: boolean) {
  const years = (key: "min_offer_experience" | "max_offer_experience") => workflowConfigSchema.shape[key].safeParse(workflow?.[key] ?? null).data ?? null;
  const minSalary = workflowConfigSchema.shape.min_salary.safeParse(workflow?.min_salary).data ?? null;
  return { min: years("min_offer_experience"), max: years("max_offer_experience"), minSalary, internships };
}
