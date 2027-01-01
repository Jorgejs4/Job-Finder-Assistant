import { expect, it, vi } from "vitest";
import { MemoryRepo } from "./memory-repo";
import { summarizeOffer } from "./summary";

it("resume una vez, guarda el resto del análisis y deja cuota para el CV", async () => {
  const repo = new MemoryRepo(), generate = vi.fn().mockResolvedValue({ summary: " Resumen. " });
  repo.jobs = [{ id: "j1", title: "Backend", company: "Acme", description: "x".repeat(200), tech: [] }, { id: "j2", title: "Corta", company: "Acme", description: "corta", tech: [] }];
  repo.analyses.set("j1", { match_score: 80 });
  expect([await summarizeOffer(repo, generate, "j2", 10), await summarizeOffer(repo, generate, "j1", 10), await summarizeOffer(repo, generate, "j1", 10)]).toEqual(["", "Resumen.", "Resumen."]);
  expect(repo.analyses.get("j1")).toEqual({ match_score: 80, summary: "Resumen." });
  expect(generate).toHaveBeenCalledTimes(1);
  repo.analyses.clear();
  await expect(summarizeOffer(repo, generate, "j1", 2)).rejects.toMatchObject({ code: "daily_limit" });
});
