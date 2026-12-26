import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../app/api/scheduler/route";

const VERCEL = {
  "ce-specversion": "1.0", "ce-type": "com.vercel.schedule.v1beta", "ce-source": "/vercel/schedules", "ce-id": "run1",
  "ce-vssscheduledat": "2026-12-26T20:00:00.000Z", "ce-vssscheduleid": "s1", "ce-vssschedulename": "tenant-scheduler",
  "ce-vssnamespace": "default", "ce-vssschedulesource": "static", "ce-vssexpression": "*/15 * * * *",
};
const run = (headers = {}) => POST(new Request("http://localhost/api/scheduler", { method: "POST", headers }));
const github = vi.fn();
beforeEach(() => { vi.stubGlobal("fetch", github); vi.stubEnv("GITHUB_TOKEN", "x"); vi.stubEnv("GITHUB_REPO", "a/b"); });
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); github.mockReset(); });

it("el reloj de Vercel lanza el programador en main", async () => {
  github.mockResolvedValue(new Response(null, { status: 204 }));
  expect((await run(VERCEL)).status).toBe(200);
  const [url, options] = github.mock.calls[0];
  expect(url).toBe("https://api.github.com/repos/a/b/actions/workflows/tenant-scheduler.yml/dispatches");
  expect(JSON.parse(options.body)).toEqual({ ref: "main" });
});
it("un rechazo de GitHub queda como error en el historial", async () => {
  github.mockResolvedValue(new Response(null, { status: 403 }));
  await expect(run(VERCEL)).rejects.toThrow("403");
});
it("no lanza nada si la petición no viene del reloj de Vercel", async () => {
  expect((await run()).status).toBe(400);
  expect(github).not.toHaveBeenCalled();
});
