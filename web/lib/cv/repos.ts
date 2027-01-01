import { withAiQuota } from "./access";
import { mentions } from "./claims";
import { StudioError } from "./errors";
import type { Generate } from "./gemini";
import { reposPrompt, type RepoInput } from "./prompts";
import type { StudioRepo } from "./repository";
import { inCv, repoTextsSchema, type BaseCv } from "./types";

/** shortcut: solo los 12 repositorios con actividad más reciente, para no alargar la petición; paginar si hace falta. */
const MAX_PROPOSALS = 12;
const USER = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
const LINK = /github\.com\/([a-z\d](?:[a-z\d-]{0,38}))(?![\w-])/i;

export type RepoProposal = { id: string; name: string; description: string; url: string };
export type RepoTech = { name: string; repos: string[] };

/** El usuario de GitHub que aparece en el CV; primero en el contacto, para no coger el enlace de un proyecto ajeno. */
export const githubUser = (cv: BaseCv) => (LINK.exec(cv.contact) ?? LINK.exec(JSON.stringify(cv)))?.[1] ?? "";

async function github(fetcher: typeof fetch, path: string, accept = "application/vnd.github+json") {
  const token = process.env.GITHUB_TOKEN;
  const response = await fetcher(`https://api.github.com/${path}`, {
    headers: { Accept: accept, "User-Agent": "job-finder-assistant", ...(token && { Authorization: `Bearer ${token}` }) },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => null);
  if (response?.ok || response?.status === 404) return response;
  if (response?.status === 403 || response?.status === 429) throw new StudioError("GitHub ha puesto un límite temporal. Prueba dentro de un rato.", 429, "github_limit");
  throw new StudioError("No se pudo leer GitHub. Inténtalo de nuevo.", 502, "github");
}

type ApiRepo = { name: string; description: string | null; language: string | null; topics?: string[]; html_url: string; fork: boolean; archived: boolean; private: boolean; size: number };

/**
 * Propone los repositorios públicos que aún no están en el CV y las tecnologías de todos los leídos,
 * para que la persona apruebe cada cosa.
 */
export async function proposeRepos(repo: StudioRepo, generate: Generate, username: unknown, limit: number, fetcher: typeof fetch = fetch): Promise<{ username: string; repos: RepoProposal[]; tech: RepoTech[] }> {
  const cv = (await repo.getBase("draft") ?? await repo.getBase("confirmed"))?.content;
  if (!cv) throw new StudioError("Crea primero tu CV.", 409, "base_cv_required");
  const typed = typeof username === "string" ? username.trim() : "";
  // Vale el usuario, «@usuario» o el enlace al perfil.
  const user = typed ? LINK.exec(typed)?.[1] ?? typed.replace(/^@/, "") : githubUser(cv);
  if (!USER.test(user)) throw new StudioError("Escribe tu usuario de GitHub o el enlace a tu perfil.", 400, "github_user");

  const list = await github(fetcher, `users/${user}/repos?type=owner&sort=pushed&per_page=100`);
  if (!list.ok) throw new StudioError("Ese usuario de GitHub no existe.", 404, "not_found");
  const own = ((await list.json()) as ApiRepo[]).filter((r) => !r.fork && !r.archived && !r.private && r.size > 0);
  // Los que ya están en el CV también se leen: sus tecnologías pueden faltar en las habilidades.
  const found = [...own.filter((r) => inCv(cv.projects, r.name)), ...own.filter((r) => !inCv(cv.projects, r.name)).slice(0, MAX_PROPOSALS)];

  const inputs: (RepoInput & { url: string })[] = (await Promise.all(found.map(async (r) => {
    const path = `repos/${user}/${encodeURIComponent(r.name)}`;
    const [readme, languages] = await Promise.all([github(fetcher, `${path}/readme`, "application/vnd.github.raw+json"), github(fetcher, `${path}/languages`)]);
    return {
      name: r.name, url: r.html_url, description: r.description ?? "", topics: r.topics ?? [],
      languages: languages.ok ? Object.keys(await languages.json()) : [],
      readme: readme.ok ? (await readme.text()).slice(0, 3000) : "",
    };
  }))).filter((r) => r.description || r.readme.trim() || r.languages.length);
  if (!inputs.length) return { username: user, repos: [], tech: [] };

  const { repos } = await withAiQuota(repo, "github", limit, () => generate(reposPrompt(inputs.map(({ url: _url, ...input }) => input)), repoTextsSchema));
  const answers = new Map(repos.map((r) => [r.name, r]));
  const tech = new Map<string, RepoTech>();
  for (const input of inputs) {
    const source = [input.description, ...input.languages, ...input.topics, input.readme].join("\n");
    // De Gemini solo vale lo que aparece en los datos del repositorio.
    const named = (answers.get(input.name)?.tech ?? []).map((t) => t.trim()).filter((t) => t && t.length <= 100 && mentions(source, t) >= 0);
    for (const name of [...input.languages, ...named]) {
      const entry = tech.get(name.toLowerCase()) ?? { name, repos: [] };
      if (!entry.repos.includes(input.name)) entry.repos.push(input.name);
      tech.set(name.toLowerCase(), entry);
    }
  }
  return {
    username: user,
    repos: inputs.flatMap(({ name, url }) => {
      const description = answers.get(name)?.description.trim().slice(0, 2000);
      return description && !inCv(cv.projects, name) ? [{ id: `gh-${name}`, name, url, description }] : [];
    }),
    tech: [...tech.values()],
  };
}
