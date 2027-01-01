import { expect, it, vi } from "vitest";
import { downloadPdf } from "./download";

it("pide el PDF con el diseño elegido y lo descarga", async () => {
  const link = { click: vi.fn(), href: "", download: "" }, design = vi.fn(() => "sobrio" as string | null);
  const fetched = vi.fn(async () => new Response("%PDF", { headers: { "content-disposition": 'attachment; filename="CV-Acme.pdf"' } }));
  vi.stubGlobal("fetch", fetched);
  vi.stubGlobal("localStorage", { getItem: design });
  vi.stubGlobal("document", { createElement: () => link });
  await downloadPdf("d1");
  design.mockReturnValue(null);
  await downloadPdf("d1");
  expect(fetched.mock.calls.map((call) => (call as unknown[])[0])).toEqual(["/api/documents/d1/pdf?design=sobrio", "/api/documents/d1/pdf"]);
  expect([link.download, link.click.mock.calls.length]).toEqual(["CV-Acme.pdf", 2]);
  vi.unstubAllGlobals();
});
