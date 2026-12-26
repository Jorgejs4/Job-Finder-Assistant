import { z } from "zod";

const words = z.array(z.string().trim().min(1).max(100)).min(1, "Añade al menos un valor").max(20).transform((list) => [...new Set(list)]);

/** Los mismos límites que `utils/workflow_config.py`, que es quien recibe esta configuración. */
export const workflowConfigSchema = z.object({
  locations: words.default(["Remoto"]),
  years_of_experience: z.number().int().min(0).max(60).default(0),
  min_salary: z.number().int().min(0).max(2_000_000).nullable().default(20000),
  max_jobs_per_scraper: z.number().int().min(1).max(2000).default(250),
  use_jobspy: z.boolean().default(true),
  jobspy_sites: words.refine((list) => list.length <= 10, "Máximo 10 portales").default(["indeed", "glassdoor", "google"]),
  headless: z.boolean().default(false),
  max_gemini_jobs: z.number().int().min(0).max(2000).default(0),
  workers: z.number().int().min(1).max(20).default(3),
  rate_limit_seconds: z.number().min(0).max(600).default(6),
  schedule_time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Usa el formato HH:MM").default("07:00"),
  frequency_hours: z.number().int().min(1).max(168).default(12),
  reanalysis_limit: z.number().int().min(0).max(2000).default(0),
  reanalysis_workers: z.number().int().min(1).max(20).default(1),
});
export type WorkflowConfig = z.infer<typeof workflowConfigSchema>;
