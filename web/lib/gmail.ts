import { companyKey, type Mail } from "./jobs/replies";

/** Solo lectura. El permiso lo pide el navegador y el correo no pasa por nuestro servidor. */
const SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const API = "https://gmail.googleapis.com/gmail/v1/users/me/messages";

type TokenReply = { access_token?: string; error?: string };
type Oauth = { initTokenClient: (options: Record<string, unknown>) => { requestAccessToken: () => void }; hasGrantedAllScopes: (reply: TokenReply, scope: string) => boolean };
const oauth = () => (window as unknown as { google?: { accounts?: { oauth2?: Oauth } } }).google?.accounts?.oauth2;

/** Se carga antes de pulsar: si no, el móvil bloquea la ventana de Google. */
export function loadGoogle(ready: () => void, failed: () => void) {
  if (oauth()) return ready();
  const script = document.createElement("script");
  script.src = "https://accounts.google.com/gsi/client";
  script.onload = ready; script.onerror = failed;
  document.head.appendChild(script);
}

export const askGmail = (clientId: string) => new Promise<string>((resolve, reject) => {
  const google = oauth()!, denied = () => reject(new Error("No has dado permiso para leer el correo."));
  google.initTokenClient({
    client_id: clientId, scope: SCOPE,
    callback: (reply: TokenReply) => reply.access_token && google.hasGrantedAllScopes(reply, SCOPE) ? resolve(reply.access_token) : denied(),
    error_callback: denied,
  }).requestAccessToken();
});

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[] };
const decode = (data: string) => new TextDecoder().decode(Uint8Array.from(atob(data.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0)));
const find = (part: Part, type: string): string => part.mimeType === type && part.body?.data ? decode(part.body.data) : (part.parts || []).reduce((found, child) => found || find(child, type), "");

/** El texto del correo, sin lo que se cita de mensajes anteriores. */
export function mailText(payload: Part): string {
  const plain = find(payload, "text/plain");
  const text = plain || new DOMParser().parseFromString(find(payload, "text/html").replace(/<(br|\/p|\/div|\/tr)[^>]*>/gi, "$&\n"), "text/html").body.textContent || "";
  // Las líneas se parten a mitad de frase: solo una línea en blanco separa párrafos.
  return text.split("\n").filter((line) => !line.startsWith(">")).join("\n").replace(/\r/g, "").replace(/(?<!\n)\n(?!\n)/g, " ").slice(0, 5000);
}

/** Los últimos correos recibidos que nombran a la empresa desde que te apuntaste. */
export async function companyMails(token: string, company: string, since: number): Promise<Mail[]> {
  const get = async <T>(url: string): Promise<T> => {
    const response = await fetch(url, { headers: { authorization: `Bearer ${token}` } }).catch(() => null);
    if (!response?.ok) throw new Error(response?.status === 403 ? "Gmail ha rechazado la lectura. Comprueba que la Gmail API está activada y que has dado el permiso." : "No se ha podido leer tu correo. Inténtalo de nuevo.");
    return response.json();
  };
  const q = `"${companyKey(company)}" after:${Math.floor(since / 1000)} -from:me`;
  const { messages = [] } = await get<{ messages?: { id: string }[] }>(`${API}?${new URLSearchParams({ q, maxResults: "10" })}`);
  return Promise.all(messages.map(async ({ id }) => {
    const mail = await get<{ internalDate: string; payload: Part & { headers?: { name: string; value: string }[] } }>(`${API}/${id}?format=full`);
    const header = (name: string) => mail.payload.headers?.find((item) => item.name.toLowerCase() === name)?.value || "";
    return { id, from: header("from"), subject: header("subject"), date: Number(mail.internalDate), text: mailText(mail.payload) };
  }));
}
