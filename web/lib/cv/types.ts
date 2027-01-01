import { z } from "zod";

const text = z.string().trim();
const required = text.min(1);
const uniqueIds = (items: { id: string }[]) => new Set(items.map((item) => item.id)).size === items.length;
const list = <T extends z.ZodType<{ id: string }>>(item: T, max: number) =>
  z.array(item).max(max).refine(uniqueIds, "Hay identificadores repetidos");

export const experienceSchema = z.object({
  id: required, role: required.max(200), company: text.max(200), period: text.max(100),
  bullets: z.array(text.max(1000)).max(20),
});
export const educationSchema = z.object({ id: required, degree: required.max(300), institution: text.max(300), year: text.max(100) });
/** `why`: por qué Gemini eligió un repositorio para esa oferta. No sale en el PDF. */
export const projectSchema = z.object({ id: required, name: required.max(200), description: text.max(2000), why: text.max(500).optional() });
/** Los proyectos importados de GitHub son opcionales: cada CV lleva solo los que encajan. */
export const isRepo = (project: { id: string }) => project.id.startsWith("gh-");
export const skillGroupSchema = z.object({ category: text.max(100), items: z.array(required.max(100)).max(60) });

export const baseCvSchema = z.object({
  name: required.max(200),
  contact: text.max(500),
  summary: text.max(3000),
  experience: list(experienceSchema, 30),
  education: list(educationSchema, 30),
  skills: z.array(skillGroupSchema).max(30),
  projects: list(projectSchema, 30),
});
export const cvContentSchema = baseCvSchema;
export const letterSchema = z.object({ paragraphs: z.array(required.max(3000)).min(1).max(12) });

/** Lo que Gemini puede devolver: textos e identificadores, nunca hechos fijos. */
export const aiCvSchema = z.object({
  summary: z.string(),
  experience: z.array(z.object({ id: z.string(), bullets: z.array(z.string()) })),
  projects: z.array(z.object({ id: z.string(), description: z.string(), why: z.string().optional() })),
  skills: z.array(z.string()),
  missing_skills: z.array(z.string()),
});
export const aiLetterSchema = letterSchema.extend({ missing_skills: z.array(z.string()) });
export const extractedCvSchema = z.object({
  name: z.string(), contact: z.string(), summary: z.string(),
  experience: z.array(z.object({ role: z.string(), company: z.string(), period: z.string(), bullets: z.array(z.string()) })),
  education: z.array(z.object({ degree: z.string(), institution: z.string(), year: z.string() })),
  skills: z.array(z.object({ category: z.string(), items: z.array(z.string()) })),
  projects: z.array(z.object({ name: z.string(), description: z.string() })),
});
export const repoTextsSchema = z.object({ repos: z.array(z.object({ name: z.string(), description: z.string(), tech: z.array(z.string()).optional() })) });
/** Si ese repositorio ya figura entre los proyectos del CV. */
export const inCv = (projects: { id: string; name: string }[], name: string) => {
  const repo = name.toLowerCase();
  return projects.some((p) => p.name.toLowerCase() === repo || p.id.toLowerCase() === `gh-${repo}`);
};

export const languageSchema = z.enum(["es", "en"]);
export const docKindSchema = z.enum(["cv", "cover_letter"]);

const answered = z.object({ question: required.max(600), answer: required.max(3000) });
export const interviewSchema = z.object({
  technical_questions: z.array(answered).min(1).max(10),
  behavioral_questions: z.array(answered).max(8),
  key_topics: z.array(required.max(300)).max(8),
  preparation_tips: z.array(required.max(600)).max(8),
});

export const feedbackSchema = z.object({
  score: z.number().int().min(0).max(10),
  good: z.array(required.max(600)).max(5),
  improve: z.array(required.max(600)).max(5),
  better: required.max(3000),
});
export type Feedback = z.infer<typeof feedbackSchema>;

export const summarySchema = z.object({ summary: z.string().max(1500) });
export const companySchema = z.object({ name: z.string().max(120), about: z.string().max(1200) });
export type CompanyNews = { title: string; link: string; source: string; date: string };
export type CompanyResearch = { name: string; about: string; news: CompanyNews[] | null };

export const answersSchema = z.object({ answers: z.array(answered).min(1).max(15) });

export type InterviewPrep = z.infer<typeof interviewSchema>;
export type FormAnswers = z.infer<typeof answersSchema>;
export type Experience = z.infer<typeof experienceSchema>;
export type BaseCv = z.infer<typeof baseCvSchema>;
/** Texto original del CV base → traducción. Se guarda con cada versión en inglés; el navegador no puede cambiarlo. */
export type Labels = Record<string, string>;
export type CvContent = BaseCv & { labels?: Labels };
export type LetterContent = z.infer<typeof letterSchema> & { labels?: Labels };
export type AiCv = z.infer<typeof aiCvSchema>;
export type ExtractedCv = z.infer<typeof extractedCvSchema>;
export type Language = z.infer<typeof languageSchema>;
export type DocKind = z.infer<typeof docKindSchema>;
export type Origin = "gemini" | "adjust" | "edit" | "restore";
export type Claim = { kind: "number" | "technology"; value: string; path: string; excerpt: string };
