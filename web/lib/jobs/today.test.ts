import { describe, expect, it } from "vitest";
import { ANY_RANGE } from "./query";
import { groupRequirements, toRequirements } from "./requirements";
import { DAILY, pickToday, sentToday } from "./today";
import type { Job } from "./types";

const now = new Date(2026, 11, 28, 12).getTime(), iso = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
const job = (id: string, extra: Partial<Job> = {}): Job => ({ id, title: `Puesto ${id}`, company: "Acme", location: "Sevilla", source: "InfoJobs", status: "Nuevo", archived: false, archiveReason: "", createdAt: "2026-12-01", score: 70, internship: false, mode: "Remoto", salary: 0, salaryMax: 0, salaryEstimated: false, hourly: "", tech: [], experience: 1, closed: false, lastSeen: iso(1), ...extra });
const ids = (jobs: Job[], applications = {}, range = ANY_RANGE) => pickToday(jobs, range, applications, now).map(({ id }) => id);

describe("solicitar hoy", () => {
  it("elige las cinco que mejor encajan, con las interesantes delante", () => {
    expect(ids([60, 90, 70, 80, 65, 75].map((score, i) => job(String(i), { score })))).toEqual(["1", "3", "5", "2", "4"]);
    expect(ids([job("a", { score: 90 }), job("b", { score: 40, status: "Interesado" })])).toEqual(["b", "a"]);
  });
  it("deja fuera lo que no se puede o no compensa solicitar", () => {
    expect(ids([job("a", { score: 49 }), job("b", { score: null }), job("c", { closed: true }), job("d", { lastSeen: iso(72) }), job("e", { archived: true }), job("f", { status: "Aplicado" }), job("g", { experience: 5 }), job("ok")], {}, { min: 0, max: 2, minSalary: null })).toEqual(["ok"]);
  });
  it("no repite la misma oferta de dos portales", () => {
    expect(ids([job("a", { title: "Técnico", score: 80 }), job("b", { title: "TECNICO", source: "LinkedIn" })])).toEqual(["a"]);
  });
  it("cuenta las de hoy y cada una deja un hueco menos", () => {
    const many = Array.from({ length: 9 }, (_, i) => job(String(i)));
    const sent = [job("x", { status: "Aplicado" }), job("y", { status: "Aplicado" })], dates = { x: { since: iso(2) }, y: { since: iso(30) } };
    expect(sentToday(sent, dates, now)).toBe(1);
    expect(ids([...many, ...sent], dates)).toHaveLength(DAILY - 1);
    const done = Array.from({ length: 6 }, (_, i) => job(`s${i}`, { status: "Aplicado" }));
    expect(ids([...many, ...done], Object.fromEntries(done.map(({ id }) => [id, { since: iso(1) }])))).toEqual([]);
  });
});

describe("requisitos", () => {
  it("distingue un análisis antiguo de una oferta sin requisitos y tolera datos raros", () => {
    expect([toRequirements(undefined), toRequirements(null), toRequirements([])]).toEqual([null, null, []]);
    expect(toRequirements([null, {}, { text: "Python", met: "sí" }])).toEqual([{ text: "Python", essential: false, met: false, evidence: "", missing: "" }]);
  });
  it("separa lo que falta según sea imprescindible o no", () => {
    const item = (text: string, essential: boolean, met: boolean) => ({ text, essential, met, evidence: "", missing: "" });
    const groups = groupRequirements([item("a", true, true), item("b", true, false), item("c", false, false), item("d", false, true)]);
    expect(Object.values(groups).map((items) => items.map(({ text }) => text))).toEqual([["a", "d"], ["b"], ["c"]]);
  });
});
