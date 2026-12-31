import { mergePreferences } from "../../../lib/preferences";
import { must, RouteError, userRoute } from "../../../lib/session";
import { botName, findChat, getUpdates, linkCode, sendMessage, TelegramError } from "../../../lib/telegram";

type Db = Parameters<Parameters<typeof userRoute>[0]>[0];
type Notify = { telegram_chat: number | null; min_score: number };

const botToken = () => process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
const isScore = (value: unknown): value is number => Number.isInteger(value) && (value as number) >= 0 && (value as number) <= 100;

async function load(db: Db, userId: string) {
  const profile = must(await db.from("user_profiles").select("preferences").eq("id", userId).single(), "No se pudo leer tu configuración.") as { preferences: { notify?: Partial<Notify> } | null };
  const saved = profile.preferences?.notify;
  const notify: Notify = { telegram_chat: typeof saved?.telegram_chat === "number" ? saved.telegram_chat : null, min_score: isScore(saved?.min_score) ? saved.min_score : 80 };
  return { preferences: profile.preferences, notify };
}

/** El identificador del chat no sale nunca del servidor. */
const view = (notify: Notify) => ({ connected: notify.telegram_chat !== null, min_score: notify.min_score });

export const GET = () => userRoute(async (db, userId) => {
  const token = botToken(), { notify } = await load(db, userId);
  const name = token ? await botName(token).catch(() => null) : null;
  return { configured: !!token, ...view(notify), link: name ? `https://t.me/${name}?start=${linkCode(userId, token)}` : null };
});

export const POST = (request: Request) => userRoute(async (db, userId) => {
  const body = await request.json().catch(() => null) as { action?: unknown; value?: unknown } | null;
  const { preferences, notify } = await load(db, userId);
  const save = async (patch: Partial<Notify>) => {
    const next = { ...notify, ...patch };
    must(await db.from("user_profiles").update({ preferences: mergePreferences(preferences, { notify: next }) }).eq("id", userId).select("id"), "No se pudo guardar el cambio.");
    return view(next);
  };

  if (body?.action === "disconnect") return save({ telegram_chat: null });
  if (body?.action === "min_score") {
    if (!isScore(body.value)) throw new RouteError("El encaje mínimo va de 0 a 100.", 400);
    return save({ min_score: body.value });
  }
  if (body?.action !== "connect") throw new RouteError("Petición no válida.", 400);

  const token = botToken();
  if (!token) throw new RouteError("Falta la clave del bot en el servidor. Los pasos están en el README de la web.", 503);
  const updates = await getUpdates(token).catch((error) => { throw error instanceof TelegramError ? new RouteError("Telegram no responde. Inténtalo de nuevo en unos minutos.", 502) : error; });
  const chat = findChat(updates, linkCode(userId, token));
  if (chat === null) throw new RouteError("Todavía no llega tu mensaje. Abre el bot, pulsa Iniciar (Start) y vuelve a probar.", 409);
  const result = await save({ telegram_chat: chat });
  // Ya está guardado: que falle el saludo no deshace la conexión.
  await sendMessage(token, chat, "Avisos activados. Te escribiré cuando haya ofertas nuevas para ti o candidaturas que reclamar.").catch(() => {});
  return result;
});
