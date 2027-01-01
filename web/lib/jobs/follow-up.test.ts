import { describe, expect, it } from "vitest";
import { applicationEntry, followUpMessage } from "./follow-up";
import { isDue, waitingDays } from "./query";

const NOW = Date.parse("2026-12-20T12:00:00Z"), ago = (days: number) => new Date(NOW - days * 86_400_000).toISOString();

describe("recordatorios de candidaturas", () => {
  it("cuenta desde lo último que pasó y solo si has aplicado", () => {
    const days = [{ since: ago(8) }, { since: ago(8), followed_at: ago(2) }, { since: ago(1), followed_at: ago(9) }, { since: null }].map((entry) => waitingDays("Aplicado", entry, NOW));
    expect(days).toEqual([8, 2, 1, null]);
    expect([waitingDays("Entrevista", { since: ago(30) }, NOW), waitingDays("Aplicado", undefined, NOW)]).toEqual([null, null]);
    expect([null, 6, 7].map(isDue)).toEqual([false, false, true]);
  });
  it("cambiar de fase borra el aviso de que ya escribiste", () => {
    const now = ago(0);
    expect(applicationEntry({ followed: true }, now)).toEqual({ followed_at: now });
    expect(applicationEntry({ status: "Entrevista" }, now)).toEqual({ since: now, followed_at: null, applied_at: now });
    expect(applicationEntry({ status: "Nuevo", followed: true }, now)).toEqual({ since: null, followed_at: null, applied_at: null });
    expect(applicationEntry({ interview_at: null }, now)).toEqual({ interview_at: null });
    expect(applicationEntry({}, now)).toEqual({});
  });
  it("escribe el mensaje con el puesto y, si la hay, la empresa", () => {
    expect(followUpMessage("Backend", "Acme")).toContain("puesto de Backend en Acme.");
    expect(followUpMessage("Backend", "")).toContain("puesto de Backend. ");
  });
});
