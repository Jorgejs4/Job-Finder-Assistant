import { afterEach, describe, expect, it, vi } from "vitest";
import { botName, findChat, getUpdates, linkCode, sendMessage, TelegramError, type Update } from "./telegram";

const TOKEN = "123:secreto-de-prueba", CODE = linkCode("u1", TOKEN);
const message = (chat: number, date: number, text = `/start ${CODE}`, type = "private"): Update => ({ update_id: date, message: { date, text, chat: { id: chat, type } } });
const reply = (body: unknown, status = 200) => vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
afterEach(() => { vi.restoreAllMocks(); });

describe("Telegram", () => {
  it("da a cada usuario un código estable que depende del token", () => {
    expect(CODE).toMatch(/^[0-9a-f]{32}$/);
    expect(linkCode("u1", TOKEN)).toBe(CODE);
    expect(new Set([CODE, linkCode("u2", TOKEN), linkCode("u1", "otro")]).size).toBe(3);
  });
  it("solo acepta tu código exacto en un chat privado, y el más reciente", () => {
    expect(findChat([message(7, 20), message(8, 10)], CODE)).toBe(7);
    expect(findChat([message(7, 1, "/start"), message(8, 2, `/start ${linkCode("u2", TOKEN)}`), message(9, 3, `/start ${CODE}`, "group"), { update_id: 4 }], CODE)).toBeNull();
  });
  it("llama a la API del bot", async () => {
    const fetcher = reply({ ok: true, result: { username: "mi_bot" } });
    expect(await botName(TOKEN, fetcher)).toBe("mi_bot");
    await sendMessage(TOKEN, 7, "Hola", fetcher);
    expect(fetcher.mock.calls[1][0]).toBe(`https://api.telegram.org/bot${TOKEN}/sendMessage`);
    expect(JSON.parse(String(fetcher.mock.calls[1][1]!.body))).toEqual({ chat_id: 7, text: "Hola" });
  });
  it("ningún fallo deja ver el token, ni en el error ni en el registro", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const broken = vi.fn<typeof fetch>(async (url) => { throw new Error(`no se pudo abrir ${String(url)}`); });
    for (const fetcher of [broken, reply({ ok: false, description: TOKEN }, 401), vi.fn<typeof fetch>(async () => new Response(TOKEN))]) {
      const error = await getUpdates(TOKEN, fetcher).catch((e: Error) => e);
      expect(error).toBeInstanceOf(TelegramError);
      expect(`${(error as Error).message} ${(error as Error).stack}`).not.toContain("secreto");
    }
    expect(JSON.stringify(log.mock.calls)).not.toContain("secreto");
    expect(log).toHaveBeenCalledTimes(3);
  });
});
