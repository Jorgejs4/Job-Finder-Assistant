import { createHmac } from "node:crypto";

/** Solo en el servidor: el token va dentro de cada dirección, así que nunca se registran direcciones ni errores originales. */
export class TelegramError extends Error {
  constructor() { super("Telegram no responde."); this.name = "TelegramError"; }
}

export type Update = { update_id?: number; message?: { date?: number; text?: string; chat?: { id?: number; type?: string } } };
const TIMEOUT_MS = 10_000;

/** Identifica a tu usuario ante el bot sin guardar nada: solo quien tiene el token puede calcularlo. */
export const linkCode = (userId: string, token: string) => createHmac("sha256", token).update(`job-finder:${userId}`).digest("hex").slice(0, 32);

async function call<T>(token: string, method: string, body: object, fetcher: typeof fetch): Promise<T> {
  let status: number | undefined;
  try {
    const response = await fetcher(`https://api.telegram.org/bot${token}/${method}`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
      cache: "no-store", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = response.status;
    const data = await response.json() as { ok?: boolean; result?: T };
    if (response.ok && data.ok) return data.result as T;
  } catch { /* El error original puede llevar la dirección con el token. */ }
  console.error("[telegram] Ha fallado la llamada", { method, status });
  throw new TelegramError();
}

export const botName = async (token: string, fetcher = fetch) => (await call<{ username: string }>(token, "getMe", {}, fetcher)).username;
/** Los últimos mensajes que ha recibido el bot: Telegram los guarda un día. */
export const getUpdates = (token: string, fetcher = fetch) => call<Update[]>(token, "getUpdates", { offset: -100, allowed_updates: ["message"] }, fetcher);
export const sendMessage = async (token: string, chat: number, text: string, fetcher = fetch) => { await call(token, "sendMessage", { chat_id: chat, text }, fetcher); };

/** El chat privado que envió tu código más recientemente. */
export function findChat(updates: Update[], code: string): number | null {
  const mine = updates.filter((update) => update.message?.chat?.type === "private" && update.message.text === `/start ${code}`)
    .sort((a, b) => (a.message!.date ?? 0) - (b.message!.date ?? 0) || (a.update_id ?? 0) - (b.update_id ?? 0));
  return mine.at(-1)?.message?.chat?.id ?? null;
}
