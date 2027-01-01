import { describe, expect, it, vi } from "vitest";
import { assembleCv, lockFixedFacts } from "./assemble";
import { confirmBase, saveDraft } from "./base-service";
import { sampleBase } from "./fixtures";
import { MemoryRepo } from "./memory-repo";
import { githubUser, proposeRepos } from "./repos";
import type { AiCv } from "./types";

const api = (name: string, extra = {}) => ({ name, description: "x", language: "Python", html_url: `https://github.com/lucia/${name}`, fork: false, archived: false, private: false, size: 1, ...extra });

describe("repositorios de GitHub", () => {
  it("saca el usuario del contacto antes que de un proyecto", () => {
    expect(githubUser(sampleBase)).toBe("");
    expect(githubUser({ ...sampleBase, contact: "https://www.github.com/lucia-m | Sevilla", summary: "github.com/otro" })).toBe("lucia-m");
  });

  it("propone solo repos propios, nuevos y con descripción", async () => {
    const repo = new MemoryRepo();
    await saveDraft(repo, { ...sampleBase, contact: "github.com/lucia" });
    await confirmBase(repo);
    const fetcher = vi.fn(async (url: string) => url.includes("/readme")
      ? new Response("Usa FastAPI")
      : url.includes("/languages") ? Response.json({ Python: 10 })
      : Response.json([api("api"), api("copia", { fork: true }), api("Tienda"), api("vacio", { description: null }), api("medias")]));
    const generate = vi.fn().mockResolvedValue({ repos: [{ name: "api", description: "Una API", tech: ["FastAPI", "Kubernetes", "python"] }, { name: "medias", description: "" }, { name: "inventado", description: "no" }] });
    const result = await proposeRepos(repo, generate, "", 50, fetcher as unknown as typeof fetch);
    expect(result.repos.map((r) => [r.id, r.description])).toEqual([["gh-api", "Una API"]]);
    // Lo que el README no nombra no se ofrece; «Tienda» ya está en el CV y aporta solo tecnologías.
    expect(result.tech).toEqual([{ name: "Python", repos: ["Tienda", "api", "vacio", "medias"] }, { name: "FastAPI", repos: ["api"] }]);
    for (const typed of [" @lucia ", "https://github.com/lucia/", "github.com/lucia?tab=repositories"])
      expect((await proposeRepos(repo, generate, typed, 50, fetcher as unknown as typeof fetch)).username).toBe("lucia");
    await expect(proposeRepos(repo, generate, "a/../b", 50, fetcher as unknown as typeof fetch)).rejects.toMatchObject({ status: 400 });
  });

  it("cada CV lleva como mucho 3 repos, o ninguno, y conserva los proyectos propios", () => {
    const repos = [1, 2, 3, 4].map((n) => ({ id: `gh-r${n}`, name: `r${n}`, description: "d" }));
    const base = { ...sampleBase, projects: [...sampleBase.projects, ...repos] };
    const ai = (ids: string[]): AiCv => ({ summary: "", experience: [], skills: [], missing_skills: [], projects: ids.map((id) => ({ id, description: "d", why: "encaja" })) });
    const { content } = assembleCv(ai(repos.map((r) => r.id)), base);
    expect(content.projects.map((p) => p.id)).toEqual(["gh-r1", "gh-r2", "gh-r3", "p1"]);
    expect(lockFixedFacts(content, base).projects[0].why).toBe("encaja");
    expect(assembleCv(ai([]), base).content.projects.map((p) => p.id)).toEqual(["p1"]);
  });
});
