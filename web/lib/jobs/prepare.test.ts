import type { SupabaseClient } from "@supabase/supabase-js";
import { describe, expect, it, vi } from "vitest";
import { sampleBase } from "../cv/fixtures";
import { MemoryRepo } from "../cv/memory-repo";
import { AUTO_LIMIT, prepare, ServerRepo } from "./prepare";

const OFFER = "Buscamos backend con Python y Kubernetes para un equipo de 40 personas. ".repeat(5);
const cv = { summary: "Desarrollo APIs en Python.", experience: [], projects: [], skills: [], missing_skills: [] };
const letter = { paragraphs: ["Hola."], missing_skills: [] };

function setup() {
  const repo = new MemoryRepo();
  repo.jobs = [{ id: "j1", title: "Backend", company: "Acme", description: OFFER, tech: [] }, { id: "j2", title: "Sin texto", company: "Acme", description: "corta", tech: [] }];
  repo.bases = [{ id: "b1", status: "confirmed", content: structuredClone(sampleBase), confirmed_facts: [], photo_path: null, source_path: null }];
  const generate = vi.fn(async (prompt: string, schema: { safeParse: (value: unknown) => { success: boolean } }) => (schema.safeParse(letter).success ? letter : cv));
  return { repo, generate };
}

describe("preparar las solicitudes del día", () => {
  it("crea lo que falta una sola vez y salta lo que no tiene texto", async () => {
    const { repo, generate } = setup();
    expect(await prepare(["j1", "j2"], repo, generate as never, 50)).toEqual({ created: 2, failed: ["offer_text_required", "offer_text_required"] });
    expect(await prepare(["j1"], repo, generate as never, 50)).toEqual({ created: 0, failed: [] });
    expect([repo.usage, generate.mock.calls.length]).toEqual([["cv", "cover_letter"], 2]);
  });
  it("para al llegar al límite", async () => {
    const { repo, generate } = setup();
    expect(await prepare(["j1"], repo, generate as never, 0)).toEqual({ created: 0, failed: ["daily_limit"] });
    const rows = Array.from({ length: AUTO_LIMIT }, () => ({ operation: "auto-cv" }));
    const db = { from: () => ({ select: () => ({ eq: () => ({ gte: async () => ({ data: rows, error: null }) }) }) }) };
    expect(await new ServerRepo(db as unknown as SupabaseClient, "u").reserveUsage("cv", 50)).toBeNull();
  });
});
