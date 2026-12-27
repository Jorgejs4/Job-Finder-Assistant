/** Mismas reglas que `worker/availability.py`: ante cualquier duda, la oferta no se da por cerrada. */
export type State = "open" | "closed" | "unknown";
export const FRESH_DAYS = 2;
export const RECHECK_MS = 3_600_000;
/** Portales que dejan comprobar una oferta. Indeed e InfoJobs lo bloquean. */
export const CHECKED_SOURCES = ["LinkedIn", "TecnoEmpleo", "GetOnBoard", "Remotive"];
const HOSTS = ["linkedin.com", "tecnoempleo.com", "getonbrd.com", "remotive.com"];
const CLOSED_TEXT = ["no longer accepting applications", "ya no se aceptan solicitudes", "closed-job__flavor"];
/** El botón de solicitar de cada portal; no depende del idioma de la página. */
const APPLY_MARKS = ["public_jobs_apply-link", 'href="#apply"', 'value="inscribirme a oferta"', "processapplyclick(this)"];
const HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
  "Accept-Language": "en",
};

/** El servidor solo abre páginas de estos portales, también al seguir una redirección. */
export function isCheckable(url: string): boolean {
  if (!URL.canParse(url)) return false;
  const { protocol, hostname, port } = new URL(url);
  return protocol === "https:" && !port && HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
}

export function classify(status: number, url: string, body: string): State {
  if (status === 404 || status === 410 || url.includes("expired_jd_redirect")) return "closed";
  if (status !== 200) return "unknown";
  const text = body.toLowerCase();
  if (CLOSED_TEXT.some((marker) => text.includes(marker))) return "closed";
  return APPLY_MARKS.some((mark) => text.includes(mark)) ? "open" : "unknown";
}

export async function checkOffer(url: string, request: typeof fetch = fetch): Promise<State> {
  try {
    for (let hop = 0, target = url; hop < 4 && isCheckable(target); hop++) {
      const response = await request(target, { headers: HEADERS, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(8000) });
      const location = response.status >= 300 && response.status < 400 && response.headers.get("location");
      if (!location) return classify(response.status, target, response.status === 200 ? await response.text() : "");
      target = new URL(location, target).href;
      if (target.includes("expired_jd_redirect")) return "closed";
    }
  } catch { /* Sin respuesta no se sabe nada. */ }
  return "unknown";
}
