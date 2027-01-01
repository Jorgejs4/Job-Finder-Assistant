import { describe, expect, it } from "vitest";
import { canonicalUrl, ownOffer } from "./own";
import { inView } from "./query";
import { OWN_SOURCE, toJob } from "./types";

const offer = { title: "Analista de datos", description: "x".repeat(200) };

describe("ofertas pegadas", () => {
  it("se guardan como tuyas e interesantes, con o sin enlace", () => {
    expect(ownOffer(offer).row).toMatchObject({ source: OWN_SOURCE, status: "Interesado", canonical_url: expect.stringMatching(/^propia:/) });
    expect(ownOffer({ ...offer, link: "HTTPS://Example.com/empleo/1/?utm_source=a&id=7#x" }).row!.canonical_url).toBe("https://example.com/empleo/1?id=7");
    expect(canonicalUrl("https://example.com/a/")).toBe("https://example.com/a");
  });
  it("dice qué falta y no admite enlaces que no sean web", () => {
    expect(ownOffer({ ...offer, title: " " }).error).toBe("Escribe el puesto.");
    expect(ownOffer({ ...offer, description: "corta" }).error).toMatch(/descripción completa/);
    expect(ownOffer({ ...offer, link: "javascript:alert(1)" }).error).toMatch(/http/);
    expect(ownOffer(null).error).toBe("Petición no válida.");
  });
  it("no caduca aunque ningún portal vuelva a verla", () => {
    const job = toJob({ id: "1", source: OWN_SOURCE, status: "Interesado", score: 20, last_seen_at: "2020-01-01T00:00:00Z", sync_status: "active" });
    expect(inView(job, "active")).toBe(true);
  });
});
