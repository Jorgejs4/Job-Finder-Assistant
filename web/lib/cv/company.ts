import { withAiQuota } from "./access";
import type { Generate } from "./gemini";
import { companyPrompt } from "./prompts";
import type { StudioRepo } from "./repository";
import { offerTextFor, requireJob } from "./service";
import { companySchema, type CompanyNews, type CompanyResearch } from "./types";

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string) => text.replace(/<!\[CDATA\[|\]\]>/g, "")
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (all, code: string) => (code[0] === "#" ? String.fromCodePoint(Number(code[1] === "x" ? `0${code.slice(1)}` : code.slice(1))) : ENTITIES[code] ?? all)).trim();
const plain = (text: string) => ` ${text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim()} `;
/** «Acme Iberia, S.L.U.» sale en prensa como «Acme Iberia». */
export const shortName = (name: string) => name.replace(/[,\s]+(s\.?\s?l\.?(\s?u\.?)?|s\.?\s?a\.?(\s?u\.?)?|inc\.?|ltd\.?|llc|gmbh)$/i, "").trim() || name;

/** Del RSS de Google Noticias, las más recientes que nombran a la empresa en el titular: el resto suele ser de otra cosa. */
export function parseNews(xml: string, name: string): CompanyNews[] {
  const wanted = plain(name);
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].flatMap(([, item]) => {
    const field = (tag: string) => decode(item.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1] ?? "");
    const source = field("source"), link = field("link"), date = new Date(field("pubDate"));
    // Google añade « - Medio» al titular.
    const title = source && field("title").endsWith(` - ${source}`) ? field("title").slice(0, -source.length - 3) : field("title");
    if (!/^https:\/\//.test(link) || !plain(title).includes(wanted)) return [];
    return [{ title, link, source, date: Number.isNaN(date.getTime()) ? "" : date.toISOString() }];
  }).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
}

/** Noticias del último año. `null` si no se han podido consultar, que no es lo mismo que no haber ninguna. */
export async function fetchNews(name: string, get: typeof fetch = fetch): Promise<CompanyNews[] | null> {
  const query = new URLSearchParams({ q: `"${name}" when:1y`, hl: "es", gl: "ES", ceid: "ES:es" });
  try {
    const response = await get(`https://news.google.com/rss/search?${query}`, { signal: AbortSignal.timeout(10_000) });
    return response.ok ? parseNews(await response.text(), name) : null;
  } catch {
    return null;
  }
}

/** A qué se dedica (según la oferta) y sus noticias; se guarda con el análisis de la oferta. */
export async function researchCompany(repo: StudioRepo, generate: Generate, jobId: string, limit: number, news = fetchNews): Promise<CompanyResearch> {
  const job = await requireJob(repo, jobId);
  const offer = offerTextFor(job, await repo.listDocs(jobId));
  const found = await withAiQuota(repo, "company", limit, () => generate(companyPrompt(job.company ?? "", offer), companySchema));
  const name = shortName(found.name.trim());
  const research: CompanyResearch = { name, about: found.about.trim(), news: name ? await news(name) : [] };
  await repo.saveAnalysis(jobId, { company_research: research });
  return research;
}
