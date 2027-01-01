import { withAiQuota } from "./access";
import { StudioError } from "./errors";
import type { Generate } from "./gemini";
import { reposPrompt, type RepoInput } from "./prompts";
import type { StudioRepo } from "./repository";
import { isRepo, repoTextsSchema, type BaseCv } from "./types";

/** shortcut: solo los 12 repositorios con actividad más reciente, para no alargar la petición; paginar si hace falta. */
const MAX_PROPOSALS = 12;
const USER = /^[a-z\d](?:[a-z\d-]{0,38})$/i;
const LINK = /github\.com\/([a-z\d](?:[a-z\d-]{0,38}))(?![\w-])/i;

export type RepoProposal = { id: string; name: string; description: string; url: string };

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

/** Repositorios públicos que aún no están en el CV, resumidos para que la persona apruebe cada uno. */
export async function proposeRepos(repo: StudioRepo, generate: Generate, username: unknown, limit: number, fetcher: typeof fetch = fetch): Promise<{ username: string; repos: RepoProposal[] }> {
  const cv = (await repo.getBase("draft") ?? await repo.getBase("confirmed"))?.content;
  if (!cv) throw new StudioError("Crea primero tu CV.", 409, "base_cv_required");
  const typed = typeof username === "string" ? username.trim() : "";
  // Vale el usuario, «@usuario» o el enlace al perfil.
  const user = typed ? LINK.exec(typed)?.[1] ?? typed.replace(/^@/, "") : githubUser(cv);
  if (!USER.test(user)) throw new StudioError("Escribe tu usuario de GitHub o el enlace a tu perfil.", 400, "github_user");

  const list = await github(fetcher, `users/${user}/repos?type=owner&sort=pushed&per_page=100`);
  if (!list.ok) throw new StudioError("Ese usuario de GitHub no existe.", 404, "not_found");
  const known = new Set(cv.projects.flatMap((p) => (isRepo(p) ? [p.id.toLowerCase(), p.name.toLowerCase()] : [p.name.toLowerCase()])));
  const found = ((await list.json()) as ApiRepo[])
    .filter((r) => !r.fork && !r.archived && !r.private && r.size > 0 && !known.has(r.name.toLowerCase()) && !known.has(`gh-${r.name}`.toLowerCase()))
    .slice(0, MAX_PROPOSALS);

  const inputs: (RepoInput & { url: string })[] = (await Promise.all(found.map(async (r) => {
    const readme = await github(fetcher, `repos/${user}/${encodeURIComponent(r.name)}/readme`, "application/vnd.github.raw+json");
    return { name: r.name, url: r.html_url, description: r.description ?? "", language: r.language ?? "", topics: r.topics ?? [], readme: readme.ok ? (await readme.text()).slice(0, 3000) : "" };
  }))).filter((r) => r.description || r.readme.trim());
  if (!inputs.length) return { username: user, repos: [] };

  const { repos } = await withAiQuota(repo, "github", limit, () => generate(reposPrompt(inputs.map(({ url: _url, ...input }) => input)), repoTextsSchema));
  const texts = new Map(repos.map((r) => [r.name, r.description.trim().slice(0, 2000)]));
  return {
    username: user,
    repos: inputs.flatMap(({ name, url }) => (texts.get(name) ? [{ id: `gh-${name}`, name, url, description: texts.get(name)! }] : [])),
  };
}
