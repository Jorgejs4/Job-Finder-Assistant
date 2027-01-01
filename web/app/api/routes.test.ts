/// <reference types="vite/client" />
/** Las rutas de la API de verdad, con una base de datos falsa. En la prueba de la web (qa) van simuladas. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRepo } from "../../lib/cv/memory-repo";
import { sampleBase } from "../../lib/cv/fixtures";

const USER = "00000000-0000-4000-8000-000000000001";
const ID = "11111111-0000-4000-8000-000000000000";
type Op = [string, ...unknown[]];
type Call = { table: string; ops: Op[] };
type Reply = { data?: unknown; error?: { code?: string; message: string } | null };

const state = vi.hoisted(() => ({
  user: null as null | { id: string; email: string },
  calls: [] as unknown[],
  answer: (_table: string, _ops: unknown[]): unknown => ({}),
  repo: null as unknown,
  launch: vi.fn(),
  generate: vi.fn(),
}));

/** Cualquier cadena de la librería de Supabase: apunta lo pedido y responde lo que diga la prueba. */
const query = (table: string) => {
  const ops: Op[] = [];
  const chain: object = new Proxy({}, { get: (_, name) => name === "then"
    ? (done: (value: Reply) => void) => { state.calls.push({ table, ops }); done({ data: null, error: null, ...(state.answer(table, ops) as Reply) }); }
    : (...args: unknown[]) => { ops.push([String(name), ...args]); return chain; } });
  return chain;
};
const file = { upload: async () => ({ error: null }), download: async () => ({ data: new Blob(["x"]), error: null }) };
const db = {
  from: query, rpc: (name: string, args: unknown) => query(`rpc:${name}`) && Promise.resolve({ data: args && "id-1", error: null }),
  storage: { from: () => file },
  auth: { getUser: async () => ({ data: { user: state.user } }), exchangeCodeForSession: async (code: string) => ({ error: code === "ok" ? null : { message: "no" } }) },
};
vi.mock("../../lib/supabase-server", () => ({ supabaseServer: async () => db }));
vi.mock("../../lib/github", () => ({ launchWorkflow: state.launch }));
vi.mock("../../lib/cv/gemini", async (original) => ({ ...await original<object>(), serverGenerate: () => state.generate }));
vi.mock("../../lib/cv/repository", async (original) => ({ ...await original<object>(), SupabaseRepo: function () { return state.repo; } }));
vi.mock("next/server", async (original) => ({ ...await original<object>(), after: () => {} }));
vi.mock("@vercel/schedules", () => ({ handleSchedule: (fn: unknown) => fn }));

const routes = import.meta.glob<Record<string, (request: Request, context: unknown) => Promise<Response>>>("./**/route.ts", { eager: true });
const VERBS = ["GET", "POST", "PUT", "PATCH", "DELETE"];
/** No piden sesión: el calendario solo convierte sus parámetros y el programador solo lo puede llamar Vercel. */
const PUBLIC = ["./calendar/route.ts", "./scheduler/route.ts"];
const context = { params: Promise.resolve({ id: ID }) };
const request = (body?: unknown, url = "http://x/api", method = "POST") =>
  new Request(url, { method, ...(body !== undefined && { body: JSON.stringify(body), headers: { "content-type": "application/json" } }) });
const call = async (path: string, verb: string, body?: unknown, url?: string) => {
  const response = await routes[`./${path}/route.ts`][verb](request(body, url, verb === "GET" ? "GET" : "POST"), context);
  return { status: response.status, body: await response.clone().json().catch(() => null), response };
};
const calls = () => state.calls as Call[];
/** Cada consulta se limita a quien ha iniciado sesión, aunque la base de datos ya lo exija. */
const expectScoped = () => {
  for (const { table, ops } of calls().filter((c) => !c.table.startsWith("rpc:"))) {
    const scoped = ops.some(([name, a, b]) => (name === "eq" && a === (table === "user_profiles" ? "id" : "user_id") && b === USER)
      || (name === "insert" && (a as { user_id?: string }).user_id === USER));
    expect(scoped, `${table}: ${ops.map((o) => o[0]).join(".")}`).toBe(true);
  }
};
const used = (table: string, verb: string) => calls().filter((c) => c.table === table).flatMap((c) => c.ops).find(([name]) => name === verb)?.[1] as Record<string, unknown> | undefined;
const answers = (map: Record<string, unknown>) => { state.answer = (table) => ({ data: map[table] ?? null }); };

let repo: MemoryRepo;
beforeEach(() => {
  state.user = { id: USER, email: "a@b.es" };
  state.calls = [];
  state.answer = () => ({});
  state.repo = repo = new MemoryRepo();
  state.launch.mockReset().mockResolvedValue(new Response(null, { status: 204 }));
  state.generate.mockReset();
  vi.stubEnv("CV_STUDIO_ALLOWED_EMAILS", "a@b.es");
  vi.stubEnv("GITHUB_TOKEN", "t");
  vi.stubEnv("GITHUB_REPO", "o/r");
  vi.stubEnv("TELEGRAM_BOT_TOKEN", "");
});

describe("sin sesión no se entra en ninguna ruta", () => {
  // Se recorren solas: una ruta nueva entra en esta prueba sin tocar nada.
  for (const [path, route] of Object.entries(routes).filter(([path]) => !PUBLIC.includes(path)))
    for (const verb of VERBS.filter((verb) => route[verb]))
      it(`${verb} ${path}`, async () => {
        state.user = null;
        expect((await route[verb](request(verb === "GET" ? undefined : {}, "http://x/api?part=0", verb), context)).status).toBe(401);
        expect(calls()).toEqual([]);
      });
  it("el Estudio no admite otras cuentas", async () => {
    state.user = { id: USER, email: "otra@b.es" };
    expect((await call("base-cv", "GET")).status).toBe(403);
  });
});

describe("ofertas", () => {
  it("lee una parte y rechaza las que no existen", async () => {
    answers({ jobs: [] });
    expect((await call("jobs", "GET", undefined, "http://x?part=0")).body).toEqual({ jobs: [] });
    expect((await call("jobs", "GET", undefined, "http://x?part=99")).status).toBe(400);
    expectScoped();
  });
  it("guarda una pegada, y si ya la tenías la vuelve a enseñar", async () => {
    answers({ jobs: { id: ID }, user_profiles: { preferences: {} }, job_runs: [] });
    const offer = { title: "Analista", description: "x".repeat(200) };
    expect((await call("jobs", "POST", offer)).body).toEqual({ id: ID });
    expect(state.launch).toHaveBeenCalledWith("tenant-reanalyze.yml", expect.objectContaining({ user_id: USER }));
    state.answer = (table, ops) => table !== "jobs" ? { data: table === "job_runs" ? [] : { preferences: {} } }
      : (ops as Op[]).some(([n]) => n === "insert") ? { error: { code: "23505", message: "ya" } } : { data: { id: ID, status: "Nuevo" } };
    expect((await call("jobs", "POST", offer)).body).toEqual({ id: ID });
    expect(used("jobs", "update")).toMatchObject({ archived: false, status: "Interesado" });
    expect((await call("jobs", "POST", {})).status).toBe(400);
    expectScoped();
  });
  it("abre una y dice si ya no existe", async () => {
    answers({ jobs: { id: ID }, job_documents: [{ id: "d" }] });
    expect((await call("jobs/[id]", "GET")).body).toMatchObject({ hasDocuments: true });
    answers({});
    expect((await call("jobs/[id]", "GET")).status).toBe(404);
    expectScoped();
  });
  it("cambia estado, descarte y fecha de entrevista", async () => {
    answers({ jobs: { id: ID }, user_profiles: { preferences: { otra: 1 } } });
    expect((await call("jobs/[id]", "PATCH", { status: "Aplicado" })).body).toMatchObject({ ok: true, application: { since: expect.any(String) } });
    expect(used("user_profiles", "update")).toMatchObject({ preferences: { otra: 1 } });
    expect((await call("jobs/[id]", "PATCH", { archived: true })).body).toEqual({ ok: true });
    expect((await call("jobs/[id]", "PATCH", { interview_at: "2027-02-01T10:00:00Z" })).status).toBe(200);
    for (const bad of [{ status: "x" }, { archived: "sí" }, { interview_at: "mañana" }, { followed: false }, {}, { reason: "x", archived: false }])
      expect((await call("jobs/[id]", "PATCH", bad)).status).toBe(400);
    answers({});
    expect((await call("jobs/[id]", "PATCH", { status: "Aplicado" })).status).toBe(404);
    expectScoped();
  });
  it("un fallo de la base de datos no enseña su detalle", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.answer = () => ({ error: { message: "secreto" } });
    const result = await call("jobs/[id]", "GET");
    expect(result.status).toBe(500);
    expect(JSON.stringify(result.body)).not.toContain("secreto");
  });
  it("comprueba en el portal solo las pedidas", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("", { status: 404 })));
    answers({ jobs: [{ id: ID, canonical_url: "https://www.linkedin.com/jobs/view/1", sync_status: "active" }] });
    expect((await call("jobs/check", "POST", { ids: [ID] })).status).toBe(200);
    expect((await call("jobs/check", "POST", { ids: ["x"] })).status).toBe(400);
    expectScoped();
    vi.unstubAllGlobals();
  });
  it("filtrar solo cuenta hasta que se confirma", async () => {
    let served = false;
    state.answer = (table) => table === "user_profiles" ? { data: { preferences: { workflow: { locations: ["Sevilla"] } } } }
      : { data: served ? [] : (served = true, [{ id: ID, title: "Dev", location: "Lugo", description: "", status: "Nuevo", archived: false, archive_reason: null, score: 80, mode: "Presencial" }]) };
    const dry = await call("jobs/refilter", "POST", {});
    expect(dry.body).toMatchObject({ archived: 1, restored: 0 });
    expect(used("jobs", "update")).toBeUndefined();
    served = false;
    await call("jobs/refilter", "POST", { apply: true });
    expect(used("jobs", "update")).toMatchObject({ archived: true });
    expectScoped();
  });
});

describe("panel, configuración y búsquedas", () => {
  it("carga el panel y guarda las prácticas", async () => {
    answers({ user_profiles: { preferences: {} }, job_runs: [], base_cvs: { content: sampleBase } });
    expect((await call("panel", "GET")).body).toMatchObject({ internships: true, runs: [], skills: expect.any(Array) });
    expect((await call("panel", "PATCH", { internships: false })).status).toBe(200);
    expect((await call("panel", "PATCH", {})).status).toBe(400);
    expectScoped();
  });
  it("guarda la configuración y crea la programación si faltaba", async () => {
    state.answer = (table, ops) => ({ data: table === "user_profiles" ? { preferences: {} } : (ops as Op[]).some(([n]) => n === "insert") ? { enabled: true } : null });
    expect((await call("profile", "PATCH", { workflow: {}, enabled: true })).body).toMatchObject({ schedule: { enabled: true } });
    expect((await call("profile", "PATCH", { workflow: { locations: [] } })).status).toBe(400);
    expectScoped();
  });
  it("lanza una búsqueda y no dos a la vez", async () => {
    answers({ user_profiles: { preferences: {} }, job_runs: null });
    expect((await call("workflows", "POST", { action: "search" })).status).toBe(200);
    expect(state.launch).toHaveBeenCalledWith("tenant-scrape.yml", expect.anything());
    expect((await call("workflows", "POST", { action: "otra" })).status).toBe(400);
    answers({ user_profiles: { preferences: {} }, job_runs: [{ status: "running", started_at: new Date().toISOString() }] });
    expect((await call("workflows", "POST", { action: "reanalyze" })).status).toBe(409);
    expect((await call("workflows", "GET")).status).toBe(200);
    vi.stubEnv("GITHUB_TOKEN", "");
    expect((await call("workflows", "POST", { action: "search" })).status).toBe(503);
    expectScoped();
  });
  it("si GitHub la rechaza, no queda en cola", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    answers({ user_profiles: { preferences: {} }, job_runs: null });
    state.answer = (table, ops) => ({ data: table === "user_profiles" ? { preferences: {} } : (ops as Op[]).some(([n]) => n === "insert") ? { id: "r" } : [] });
    state.launch.mockResolvedValue(new Response(null, { status: 403 }));
    expect((await call("workflows", "POST", { action: "search" })).status).toBe(502);
    expect(calls().some((c) => c.ops.some(([n]) => n === "delete"))).toBe(true);
    expectScoped();
  });
  it("el programador avisa si GitHub no responde", async () => {
    const run = routes["./scheduler/route.ts"].POST as unknown as () => Promise<void>;
    await expect(run()).resolves.toBeUndefined();
    state.launch.mockResolvedValue(null);
    await expect(run()).rejects.toThrow("sin conexión");
  });
  it("qué aprender cuenta lo que piden las ofertas", async () => {
    answers({ jobs: [{ id: ID, title: "Dev", company: "A", tech: ["Docker"], requirements: [{ text: "Docker", essential: true, met: false }] }], base_cvs: { content: sampleBase, confirmed_facts: [] } });
    expect((await call("learn", "GET")).body).toMatchObject({ hasCv: true });
    expectScoped();
  });
  it("el calendario escapa el texto y rechaza fechas rotas", async () => {
    const ics = await (await call("calendar", "GET", undefined, "http://x?title=a;b&start=2027-01-01T10:00:00Z")).response.text();
    expect(ics).toContain("SUMMARY:Entrevista: a\\;b");
    expect(ics).toContain("DTEND:20270101T110000Z");
    expect((await call("calendar", "GET", undefined, "http://x?start=no")).status).toBe(400);
  });
});

describe("Telegram", () => {
  it("sin clave se ve como sin configurar y no se puede conectar", async () => {
    answers({ user_profiles: { preferences: { notify: { telegram_chat: 7 } } } });
    const view = (await call("telegram", "GET")).body;
    expect(view).toMatchObject({ configured: false, connected: true, min_score: 80 });
    expect(JSON.stringify(view)).not.toContain("telegram_chat");
    expect((await call("telegram", "POST", { action: "disconnect" })).body).toMatchObject({ connected: false });
    expect((await call("telegram", "POST", { action: "min_score", value: 70 })).body).toMatchObject({ min_score: 70 });
    expect((await call("telegram", "POST", { action: "min_score", value: 500 })).status).toBe(400);
    expect((await call("telegram", "POST", { action: "otra" })).status).toBe(400);
    expect((await call("telegram", "POST", { action: "connect" })).status).toBe(503);
    expectScoped();
  });
  it("pide pulsar Iniciar si no llega el mensaje", async () => {
    vi.stubEnv("TELEGRAM_BOT_TOKEN", "t");
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true, result: [] })));
    answers({ user_profiles: { preferences: {} } });
    expect((await call("telegram", "POST", { action: "connect" })).status).toBe(409);
    vi.unstubAllGlobals();
  });
});

describe("Estudio de CV", () => {
  it("base, foto y confirmación", async () => {
    expect((await call("base-cv", "GET")).body).toMatchObject({ hasStoredCv: false });
    expect((await call("base-cv", "PUT", {})).status).toBeGreaterThanOrEqual(400);
    expect((await call("base-cv", "POST", {})).status).toBeGreaterThanOrEqual(400);
    expect((await call("base-cv/photo", "GET")).status).toBe(404);
    expect((await call("base-cv/confirm", "POST")).status).toBeGreaterThanOrEqual(400);
    expect((await call("base-cv/github", "POST", { username: "-" })).status).toBeGreaterThanOrEqual(400);
    repo.bases = [{ id: "b", status: "draft", content: sampleBase, confirmed_facts: [], photo_path: null, source_path: null }];
    expect((await call("base-cv/photo", "DELETE")).body).toEqual({ ok: true });
    expect((await call("base-cv/confirm", "POST")).status).toBe(200);
  });
  it("una oferta que no existe da 404 en todo lo que usa Gemini, sin llamarlo", async () => {
    for (const path of ["answers", "summary", "company", "interview"]) expect((await call(`jobs/[id]/${path}`, "POST", {})).status, path).toBe(404);
    expect((await call("jobs/[id]/interview", "POST", { question: "¿Qué es REST?", answer: "Un estilo" })).status).toBe(404);
    expect((await call("jobs/[id]/documents", "GET")).status).toBe(404);
    expect((await call("jobs/[id]/documents", "POST", { action: "generate", kind: "cv", language: "es" })).status).toBe(404);
    expect((await call("documents/[id]/pdf", "GET")).status).toBe(404);
    expect(state.generate).not.toHaveBeenCalled();
  });
  it("clasificar correos cuenta para el límite diario", async () => {
    expect((await call("replies", "POST", { mails: "x" })).status).toBe(400);
    vi.stubEnv("CV_STUDIO_DAILY_LIMIT", "0");
    expect((await call("replies", "POST", { mails: [{ id: "m1", offer: "Dev en Acme", from: "a@acme.es", subject: "Hola", text: "Gracias" }] })).status).toBeGreaterThanOrEqual(400);
    expect(state.generate).not.toHaveBeenCalled();
  });
});

describe("entrada", () => {
  it("vuelve a la portada o al error", async () => {
    const { GET } = await import("../auth/callback/route");
    expect((await GET(request(undefined, "http://x/auth/callback?code=ok", "GET"))).headers.get("location")).toBe("http://x/");
    for (const url of ["http://x/auth/callback", "http://x/auth/callback?code=mal"]) expect((await GET(request(undefined, url, "GET"))).headers.get("location")).toBe("http://x/login?error=1");
  });
});

describe("repositorio de Supabase", () => {
  it("todas sus consultas van limitadas a tu usuario", async () => {
    const { SupabaseRepo } = await vi.importActual<typeof import("../../lib/cv/repository")>("../../lib/cv/repository");
    const mine = new SupabaseRepo(db as never, USER);
    state.answer = (table, ops) => ({ data: table === "user_profiles" ? { cv_path: "otro/cv.pdf" } : (ops as Op[]).some(([n]) => n === "order") ? [] : { id: ID, analysis: { tech_stack: ["a"] } } });
    await mine.getBase("draft");
    await mine.saveDraft({ content: sampleBase });
    await mine.updateBase(ID, { photo_path: null });
    expect(await mine.getProfileCvPath()).toBeNull(); // Una ruta de otra carpeta no vale.
    expect(await mine.getJob("x")).toBeNull();
    expect((await mine.getJob(ID))?.tech).toEqual(["a"]);
    await mine.saveAnalysis(ID, { b: 1 });
    await mine.listDocs(ID);
    await mine.getDoc(ID);
    await mine.insertDoc({} as never);
    await mine.confirmBase(ID);
    await mine.reserveUsage("x", 1);
    await mine.finishUsage(ID, "ok");
    expect(await mine.upload("a.pdf", new Uint8Array(), "application/pdf")).toBe(`${USER}/a.pdf`);
    expect(await mine.download("p")).toHaveLength(1);
    vi.spyOn(console, "error").mockImplementation(() => {});
    state.answer = () => ({ error: { code: "23505", message: "x" } });
    await expect(mine.insertDoc({} as never)).rejects.toMatchObject({ status: 409 });
    expectScoped();
  });
});
