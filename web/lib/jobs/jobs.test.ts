import { describe, expect, it } from "vitest";
import { workflowConfigSchema } from "../workflow-config";
import { archiveReason, planRefilter, workMode, type RuleInput } from "./archive-rules";
import { checkOffer, classify, isCheckable } from "./availability";
import { queueRun } from "./launch";
import { ANY_RANGE, countBy, daysSince, inView, median, LOW_SCORE, NO_FILTERS, queryJobs, skillDemand, sliderYears, toCheck, toCsv, yearsLabel, type Filters } from "./query";
import { blockedPortals, isActive, isQueued, isRunning, mergeRuns, percent, QUEUE_LIMIT_MS, RUN_LIMIT_MS } from "./runs";
import { hourlyText, isInternship, parseSalary, payText, toJob, type Job } from "./types";

const job = (extra: Partial<Job>): Job => ({ id: "1", title: "Backend", company: "Acme", location: "Sevilla", source: "Indeed", status: "Nuevo", archived: false, archiveReason: "", createdAt: "2026-12-01", score: 50, internship: false, mode: "Remoto", salary: 30000, salaryMax: 0, salaryEstimated: false, hourly: "", tech: [], experience: null, closed: false, lastSeen: new Date().toISOString(), ...extra });
const rule = (extra: Partial<RuleInput>): RuleInput => ({ id: "1", title: "Backend", location: "Sevilla, España", description: "", status: "Nuevo", archived: false, archive_reason: null, score: 50, mode: "Presencial", ...extra });

describe("ofertas", () => {
  it("entiende los formatos de salario y descarta lo que no es anual", () => {
    expect(["38000", "38.000 €", "38.000,50 €", "30k - 40k", "38.000 - 45.000 €", 32000, "15 €/hora", "", null, "A convenir"].map(parseSalary))
      .toEqual([38000, 38000, 38000, 30000, 38000, 32000, 0, 0, 0, 0]);
  });
  it("normaliza filas de la base de datos", () => {
    const result = toJob({ id: "a", title: "T", source: "JobSpy/linkedin", status: "Interesante", score: 0, estimated: "32000", is_estimate: true, is_remote: true });
    expect(result).toMatchObject({ source: "LinkedIn", status: "Interesado", score: 0, salary: 32000, salaryEstimated: true, mode: "Remoto", tech: [] });
    expect(toJob({ id: "c", salary_min: 17100, salary_max: 35652, salary: "25000", estimated: "28000", is_estimate: true })).toMatchObject({ salary: 17100, salaryMax: 35652, salaryEstimated: false });
    expect(toJob({ id: "d", salary_min: 21000, salary_max: 21000 })).toMatchObject({ salary: 21000, salaryMax: 0 });
    expect(toJob({ id: "b", score: null }).score).toBeNull();
  });
  it("el sueldo por hora se lee por hora y con su equivalente al año", () => {
    const paid = toJob({ id: "a", salary_min: 31200, salary_max: 62400, hourly: { min: 15, max: 30, currency: "€" } });
    const both = "15–30 €/h (≈ 31.200–62.400 €/año a jornada completa)";
    expect([payText(paid), payText(paid, true), paid.salary]).toEqual([both, both, 31200]);
    expect(toJob({ id: "b", shown_hourly: { min: 9, max: 9, currency: "€" } }).hourly).toBe("9 €/h (≈ 18.720 €/año a jornada completa)");
    expect([{ min: null, max: 55, currency: "€" }, { min: 9.5, max: 9.5, currency: "$" }, null, "x", {}].map(hourlyText)).toEqual(["hasta 55 €/h (≈ hasta 114.400 €/año a jornada completa)", "9,50 $/h (≈ 19.760 $/año a jornada completa)", "", "", ""]);
    expect([payText(job({ salaryEstimated: true })), payText(job({ salaryMax: 36000 }), true), payText(job({ salary: 0 }))]).toEqual(["≈ 30.000 €", "30.000 € – 36.000 €", ""]);
  });
  it("la modalidad que dice el portal manda sobre la de la IA", () => {
    const mode = (location: string, ai: string, extra = {}) => toJob({ id: "a", source: "TecnoEmpleo", location, mode: ai, ...extra }).mode;
    expect(["100% remoto (100% remoto)", "En remoto, ES", "Remoto (Sudamérica)", "Teletrabajo in 41018 Sevilla"].map((place) => mode(place, "Híbrido"))).toEqual(Array(4).fill("Remoto"));
    expect(["Granada (Híbrido)", "Madrid (50% remoto)", "Híbrido, 2 días en remoto"].map((place) => mode(place, "Remoto"))).toEqual(Array(3).fill("Híbrido"));
    expect([mode("Sevilla, España", "Híbrido"), mode("LATAM", "Presencial"), mode("Lugo (Presencial)", "Remoto")]).toEqual(["Híbrido", "Presencial", "Presencial"]);
    expect([mode("USA", "Híbrido", { source: "Remotive" }), mode("Sevilla, España", "Híbrido", { source: "InfoJobs", is_remote: true }), mode("Sevilla", "Híbrido", { source: "JobSpy/indeed", is_remote: true })]).toEqual(["Remoto", "Remoto", "Híbrido"]);
  });
  it("separa las vistas: un encaje de 0 está analizado", () => {
    const jobs = [job({ id: "a", score: 0 }), job({ id: "b", score: null }), job({ id: "c", archived: true })];
    const ids = (view: "active" | "unanalyzed" | "archived") => queryJobs(jobs, view, { ...NO_FILTERS, low: true }).map((x) => x.id);
    expect([ids("active"), ids("unanalyzed"), ids("archived")]).toEqual([["a"], ["b"], ["c"]]);
  });
  it("busca sin acentos por varias palabras y combina filtros", () => {
    const jobs = [job({ id: "a", title: "Programación Python", company: "Beta" }), job({ id: "b", tech: ["Python"], salary: 0 })];
    expect(queryJobs(jobs, "active", { ...NO_FILTERS, search: "programacion beta" }).map((x) => x.id)).toEqual(["a"]);
    expect(queryJobs(jobs, "active", { ...NO_FILTERS, search: "PYTHON", minSalary: 20000 }).map((x) => x.id)).toEqual(["a"]);
  });
  it("ordena por encaje, salario y fecha", () => {
    const jobs = [job({ id: "a", score: 10, salary: 9e4 }), job({ id: "b", score: 90, createdAt: "2026-11-01" }), job({ id: "c", score: 20, createdAt: "2026-12-20", salary: 0 })];
    const ids = (sort: "score" | "salary" | "recent") => queryJobs(jobs, "active", { ...NO_FILTERS, low: true, sort }).map((x) => x.id).join("");
    expect([ids("score"), ids("salary"), ids("recent")]).toEqual(["bca", "abc", "cab"]);
  });
  it("esconde las de encaje bajo hasta que las pides, salvo las que ya sigues", () => {
    const jobs = [job({ id: "a", score: LOW_SCORE }), job({ id: "b", score: LOW_SCORE - 1 }), job({ id: "c", score: 5, status: "Interesado" }), job({ id: "d", score: 5, archived: true })];
    const ids = (low: boolean, view: "active" | "archived" = "active") => queryJobs(jobs, view, { ...NO_FILTERS, low }).map((x) => x.id);
    expect([ids(false), ids(true), ids(false, "archived")]).toEqual([["a", "c"], ["a", "b", "c"], ["d"]]);
  });
  it("reconoce las prácticas por el título y las oculta solo si lo pides", () => {
    expect(["Prácticas en Desarrollo Web", "BECA IT", "Becario/a Odoo", "Software Engineer Intern", "Data Analyst Trainee", "Practicante de Sistemas", "Engineering Internship Program"].map(isInternship)).toEqual(Array(7).fill(true));
    expect(["Consultor de buenas prácticas", "Internal Tools Engineer", "International Sales", "Auditor interno", "Práctica clínica", "Becquerel Analyst", null].map(isInternship)).toEqual(Array(7).fill(false));
    const jobs = [job({ id: "a" }), job({ id: "b", internship: true }), job({ id: "c", internship: true, status: "Interesado" })];
    const ids = (range = ANY_RANGE, years: [number, number] | null = null) => queryJobs(jobs, "active", { ...NO_FILTERS, years }, range).map((x) => x.id);
    expect([ids(), ids({ ...ANY_RANGE, internships: false }), ids({ ...ANY_RANGE, internships: false }, [0, 10])]).toEqual([["a", "b", "c"], ["a", "c"], ["a", "c"]]);
  });
  it("calcula las estadísticas", () => {
    expect([median([]), median([3, 1, 2]), median([1, 2])]).toEqual([0, 2, 2]);
    expect(countBy([job({ mode: "" }), job({}), job({})], (x) => x.mode)).toEqual([{ name: "Remoto", count: 2 }]);
    expect(skillDemand([job({ tech: ["Python", "python", "SQL"] }), job({ tech: ["Python"] })], ["PYTHON"])).toEqual([{ name: "Python", count: 2, owned: true }, { name: "SQL", count: 1, owned: false }]);
    expect(daysSince("2026-12-01T00:00:00Z", Date.parse("2026-12-06T12:00:00Z"))).toBe(5);
  });
  it("protege el CSV de fórmulas y comillas", () => {
    const csv = toCsv([job({ title: '=HYPERLINK("x")' })]);
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
  });
});

describe("ofertas disponibles", () => {
  const old = new Date(Date.now() - 3 * 86_400_000).toISOString(), yesterday = new Date(Date.now() - 86_400_000).toISOString();
  it("oculta las cerradas y las que hace días que no se confirman, también si las sigues, pero no el archivo", () => {
    const shown = (extra: Partial<Job>, view: "active" | "archived" = "active") => inView(job(extra), view);
    expect([shown({}), shown({ closed: true }), shown({ lastSeen: old }), shown({ lastSeen: "" })]).toEqual([true, false, false, false]);
    expect([shown({ closed: true, status: "Aplicado" }), shown({ status: "Aplicado" }), shown({ closed: true, archived: true }, "archived")]).toEqual([false, true, true]);
  });
  it("respeta el rango de experiencia y enseña lo que no lo dice", () => {
    const shown = (experience: number | null) => inView(job({ experience }), "active", { ...ANY_RANGE, min: 1, max: 3 });
    expect([null, 0, 1, 3, 4].map(shown)).toEqual([true, false, true, true, false]);
    expect(inView(job({ experience: 15 }), "active", ANY_RANGE)).toBe(true);
  });
  it("oculta solo el sueldo publicado cuyo tope no llega al mínimo, y nunca una candidatura", () => {
    const shown = (extra: Partial<Job>) => inView(job(extra), "active", { ...ANY_RANGE, minSalary: 30000 });
    expect([shown({ salary: 25000 }), shown({ salary: 25000, salaryMax: 29000 }), shown({ salary: 30000 }), shown({ salary: 25000, salaryMax: 35000 }), shown({ salary: 0 }), shown({ salary: 25000, salaryEstimated: true })])
      .toEqual([false, false, true, true, true, true]);
    expect(shown({ salary: 25000, status: "Aplicado" })).toBe(true);
    expect(inView(job({ salary: 1000 }), "active", ANY_RANGE)).toBe(true);
  });
  it("lee experiencia y cierre de la base de datos", () => {
    expect(toJob({ id: "a", years: 0, stated_years: 5 }).experience).toBe(0);
    expect(toJob({ id: "a", years: -1, stated_years: 5 }).experience).toBe(5);
    expect(toJob({ id: "a", years: null }).experience).toBeNull();
    expect([toJob({ id: "a", sync_status: "missing" }).closed, toJob({ id: "a", sync_status: "closed" }).closed]).toEqual([false, true]);
    const seen = (source: string, sync_status: string) => toJob({ id: "a", source, sync_status, last_seen_at: yesterday }).lastSeen;
    expect([seen("InfoJobs", "missing"), seen("JobSpy/indeed", "missing"), seen("LinkedIn", "missing"), seen("InfoJobs", "active")]).toEqual(["", "", yesterday, yesterday]);
  });
  it("comprueba solo lo primero, de portales que lo permiten y sin repetir", () => {
    const jobs = [job({ id: "a", source: "LinkedIn", lastSeen: yesterday }), job({ id: "b", source: "Indeed", lastSeen: yesterday }), job({ id: "c", source: "LinkedIn" }), job({ id: "d", source: "Remotive", lastSeen: yesterday })];
    expect(toCheck(jobs, ANY_RANGE, new Set(["d"]))).toEqual(["a"]);
    const many = Array.from({ length: 40 }, (_, i) => job({ id: String(i), source: "LinkedIn", lastSeen: yesterday }));
    expect(toCheck(many, ANY_RANGE, new Set())).toHaveLength(30);
  });
  it("solo da por cerrada una respuesta clara", () => {
    expect([classify(404, "", ""), classify(200, "", '<a href="#apply">'), classify(200, "", "JobPosting"), classify(200, "", 'href="#apply" No longer accepting applications'), classify(200, "", "captcha"), classify(429, "", ""), classify(500, "", "JobPosting")])
      .toEqual(["closed", "open", "unknown", "closed", "unknown", "unknown", "unknown"]);
  });
  it("nunca abre direcciones de fuera de los portales, tampoco al redirigir", async () => {
    expect(["https://es.linkedin.com/jobs/view/1", "http://remotive.com/1", "https://remotive.com.evil.test/", "https://localhost/", "https://remotive.com:8443/", "//x", ""].map(isCheckable)).toEqual([true, false, false, false, false, false, false]);
    const visited: string[] = [];
    const redirect = (async (url: string) => { visited.push(url); return new Response(null, { status: 302, headers: { location: "https://169.254.169.254/" } }); }) as unknown as typeof fetch;
    expect(await checkOffer("https://remotive.com/1", redirect)).toBe("unknown");
    expect(visited).toEqual(["https://remotive.com/1"]);
    expect(await checkOffer("https://remotive.com/1", (async () => { throw new Error("red"); }) as unknown as typeof fetch)).toBe("unknown");
  });
});

describe("reglas de archivado", () => {
  it("decide la modalidad por ubicación, título y descripción antes que por la IA", () => {
    expect([workMode(rule({ location: "Remoto" })), workMode(rule({ title: "Dev híbrido" })), workMode(rule({ mode: "Remoto", location: "Madrid, España" })), workMode(rule({ mode: "Remoto", location: "España" }))])
      .toEqual(["Remoto", "Híbrido", "Presencial", "Remoto"]);
  });
  it("archiva lo que queda fuera de cualquiera de tus ubicaciones", () => {
    expect(archiveReason(rule({ location: "Madrid, España" }), ["Sevilla", "Remoto"])).toBe("Presencial fuera de tus ubicaciones");
    expect(archiveReason(rule({ location: "Málaga, España" }), ["Sevilla", "malaga"])).toBeNull();
    expect(archiveReason(rule({ location: "Madrid, España" }), ["Remoto"])).toBeNull();
    expect(archiveReason(rule({ score: 5 }), ["Sevilla"])).toContain("Encaje");
  });
  it("respeta lo manual, lo no analizado y las candidaturas en marcha", () => {
    const out = { location: "Madrid, España" };
    expect(planRefilter([rule({ ...out, status: "Aplicado" }), rule({ ...out, score: null }), rule({ archived: true, archive_reason: "Archivado manualmente" }), rule({ archived: true, archive_reason: "manual" }), rule({ archived: true, archive_reason: "De otro sector" }), rule({ archived: true, archive_reason: "Fuera de tu zona" }), rule({ archived: true, archive_reason: "Repetida en otro portal" })], ["Sevilla"])).toEqual([]);
    // Lo que archivó este mismo filtro sí lo recupera cuando añades esa ciudad.
    expect(planRefilter([rule({ id: "z", ...out, archived: true, archive_reason: "Presencial fuera de tus ubicaciones" })], ["Madrid"])).toEqual([{ id: "z", archived: false, reason: null }]);
    expect(planRefilter([rule({ id: "x", archived: true, archive_reason: "match < 10% (5%)" }), rule({ id: "y", ...out })], ["Sevilla"]))
      .toEqual([{ id: "x", archived: false, reason: null }, { id: "y", archived: true, reason: "Presencial fuera de tus ubicaciones" }]);
  });
});

describe("búsquedas en marcha", () => {
  it("solo cuenta una ejecución abierta que aún puede estar corriendo", () => {
    const now = Date.parse("2026-12-01T12:00:00Z"), run = (status: string, age: number) => isRunning({ status, started_at: new Date(now - age).toISOString() }, now);
    expect([run("running", 0), run("running", RUN_LIMIT_MS - 1), run("running", RUN_LIMIT_MS), run("completed", 0), run("failed", 0)]).toEqual([true, true, false, false, false]);
  });
});

describe("cola y progreso", () => {
  const now = Date.parse("2026-12-01T12:00:00Z"), run = (status: string, age: number) => ({ status, started_at: new Date(now - age).toISOString() });
  it("una búsqueda en cola cuenta como activa solo un rato", () => {
    expect([isQueued(run("queued", 0), now), isQueued(run("queued", QUEUE_LIMIT_MS), now), isQueued(run("running", 0), now)]).toEqual([true, false, false]);
    expect([run("queued", 0), run("queued", QUEUE_LIMIT_MS), run("running", QUEUE_LIMIT_MS), run("completed", 0)].map((r) => isActive(r, now))).toEqual([true, false, true, false]);
  });
  it("reparte la barra entre las tres fases", () => {
    const at = (phase: "portals" | "review" | "analyze", done: number, total: number) => percent({ phase, done, total, found: 0 });
    expect([at("portals", 0, 35), at("portals", 35, 35), at("review", 1, 2), at("analyze", 0, 0), at("analyze", 12, 60), at("analyze", 70, 60), percent(undefined)]).toEqual([0, 50, 55, 60, 68, 100, null]);
  });
  it("pone delante lo último del servidor y olvida lo que allí ya no existe", () => {
    const row = (id: string, hour: number, status = "completed") => ({ id, status, started_at: `2026-12-01T${hour}:00:00Z` });
    expect(mergeRuns([row("b", 11, "queued"), row("a", 10)], row("b", 12, "running")).map((r) => `${r.id} ${r.status}`)).toEqual(["b running", "a completed"]);
    expect(mergeRuns([row("a", 10)], row("c", 12)).map((r) => r.id)).toEqual(["c", "a"]);
    expect(mergeRuns([row("fantasma", 12, "queued"), row("a", 10)], row("a", 10)).map((r) => r.id)).toEqual(["a"]);
  });
});

describe("lanzar una búsqueda", () => {
  function fake(open: { status: string; started_at: string }[]) {
    const log: string[] = [];
    const query = (result: unknown): object => new Proxy({}, { get: (_, key) => (key === "then" ? (done: (value: unknown) => void) => done({ data: result, error: null }) : () => query(result)) });
    const db = { from: () => ({ select: () => query(open), insert: (row: { status: string }) => { log.push(row.status); return query({ id: "n" }); }, delete: () => { log.push("borrada"); return query(null); } }) };
    return { db: db as never, log };
  }
  const answer = (status: number) => async () => new Response(null, { status });
  it("apunta la fila en cola antes de lanzar", async () => {
    const { db, log } = fake([{ status: "queued", started_at: new Date(Date.now() - QUEUE_LIMIT_MS).toISOString() }]);
    expect(await queueRun(db, "u", answer(204))).toEqual({ id: "n" });
    expect(log).toEqual(["queued"]);
  });
  it("no lanza dos a la vez", async () => {
    for (const status of ["queued", "running"]) {
      const { db, log } = fake([{ status, started_at: new Date().toISOString() }]);
      await expect(queueRun(db, "u", answer(204))).rejects.toMatchObject({ status: 409 });
      expect(log).toEqual([]);
    }
  });
  it("borra la fila si GitHub no lanza el proceso", async () => {
    for (const dispatch of [answer(403), async () => null]) {
      const { db, log } = fake([]);
      await expect(queueRun(db, "u", dispatch)).rejects.toMatchObject({ status: 502 });
      expect(log).toEqual(["queued", "borrada"]);
    }
  });
});

describe("control de experiencia", () => {
  const range = { min: null, max: 2, minSalary: 30000 };
  const jobs = [job({ id: "dentro", experience: 1 }), job({ id: "nd" }), job({ id: "fuera", experience: 4 }), job({ id: "sinNota", experience: 5, score: null }),
    job({ id: "pendiente", experience: 1, score: null }), job({ id: "ndPendiente", score: null }), job({ id: "veterana", experience: 15 }),
    job({ id: "barata", experience: 4, salary: 20000 }), job({ id: "aplicada", experience: 12, status: "Aplicado", salary: 20000 }), job({ id: "cerrada", experience: 4, closed: true })];
  const ids = (filters: Partial<Filters>) => queryJobs(jobs, "active", { ...NO_FILTERS, ...filters }, range).map((x) => x.id).sort();
  it("sin tocarlo se ve lo mismo que antes", () => {
    expect(ids({})).toEqual(["aplicada", "dentro", "nd"]);
  });
  it("al ampliarlo salen las ocultas, también las que no se analizaron", () => {
    expect(ids({ years: [0, 5] })).toEqual(["dentro", "fuera", "nd", "sinNota"]);
    expect(ids({ years: [0, 10] })).toEqual(["aplicada", "dentro", "fuera", "nd", "sinNota", "veterana"]);
    expect(ids({ years: [10, 10] })).toEqual(["aplicada", "nd", "veterana"]);
  });
  it("una vez movido filtra también las candidaturas", () => {
    expect(ids({ years: [0, 2] })).toEqual(["dentro", "nd"]);
  });
  it("puede quitar las que no dicen la experiencia, con o sin moverlo", () => {
    expect(ids({ unknownYears: false })).toEqual(["aplicada", "dentro"]);
    expect(ids({ unknownYears: false, years: [4, 5] })).toEqual(["fuera", "sinNota"]);
  });
  it("empieza en el rango guardado y lo dice en palabras", () => {
    expect([sliderYears(ANY_RANGE), sliderYears(range), sliderYears({ min: 12, max: 20, minSalary: null })]).toEqual([[0, 10], [0, 2], [10, 10]]);
    expect(([[0, 2], [3, 3], [1, 1], [5, 10], [10, 10], [0, 10]] as [number, number][]).map(yearsLabel)).toEqual(["0 a 2 años", "3 años", "1 año", "5 años o más", "10 años o más", "cualquiera"]);
  });
});

describe("configuración", () => {
  it("acepta configuraciones guardadas con ajustes que ya no existen y los descarta", () => {
    const parsed = workflowConfigSchema.parse({ workers: 5, rate_limit_seconds: 2, reanalysis_workers: 4, frequency_hours: 24 });
    expect(parsed.frequency_hours).toBe(24);
    for (const key of ["workers", "rate_limit_seconds", "reanalysis_workers"]) expect(parsed).not.toHaveProperty(key);
  });
  it("rellena valores y rechaza lo que el buscador no aceptaría", () => {
    expect(workflowConfigSchema.parse({ locations: ["Sevilla", "Sevilla"] })).toMatchObject({ locations: ["Sevilla"], frequency_hours: 12 });
    for (const bad of [{ locations: [] }, { schedule_time: "25:00" }, { frequency_hours: 0 }, { max_jobs_per_scraper: 5000 }, { min_offer_experience: 5, max_offer_experience: 2 }, { max_offer_experience: 21 }]) expect(workflowConfigSchema.safeParse(bad).success).toBe(false);
  });
});

describe("portales que no se dejan leer", () => {
  const info = "InfoJobs: búsqueda incompleta (pide una verificación)", run = (day: number, errors: string[], extra = {}) => ({ status: "completed", started_at: `2026-12-${String(day).padStart(2, "0")}T08:00:00Z`, stats: { new: 0 }, errors, ...extra });
  it("avisa a la tercera seguida y cuenta la racha entera", () => {
    expect(blockedPortals([run(12, [info]), run(11, [info])])).toEqual([]);
    expect(blockedPortals([run(10, []), run(12, [info]), run(13, ["InfoJobs: 0 ofertas (pide una verificación)", "Remotive: 0 ofertas"]), run(11, [info])])).toMatchObject([{ portal: "InfoJobs", runs: 3, reason: "pide una verificación", link: "https://www.infojobs.net" }]);
  });
  it("se quita en cuanto el portal vuelve; las que siguen en marcha o no leen portales no cuentan", () => {
    const three = [run(10, [info]), run(11, [info]), run(12, [info])];
    expect(blockedPortals([...three, run(13, [])])).toEqual([]);
    expect(blockedPortals([...three, run(13, [], { status: "running" }), run(14, [], { stats: {} })])).toHaveLength(1);
  });
  it("«nada nuevo» y los fallos de una oferta no son bloqueos", () => {
    const errors = ["LinkedIn: 0 ofertas (nada nuevo desde la última búsqueda)", "https://x.test/1: Gemini no ha respondido (503)"];
    expect(blockedPortals([10, 11, 12].map((day) => run(day, errors)))).toEqual([]);
    expect(blockedPortals([10, 11, 12].map((day) => run(day, ["JobSpy/indeed: 0 ofertas (error 403)"])))[0]).toMatchObject({ portal: "Indeed" });
  });
});
