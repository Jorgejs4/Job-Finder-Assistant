import { describe, expect, it } from "vitest";
import type { Generate } from "../cv/gemini";
import { companyKey, mentions, propose, toSend, type Mail } from "./replies";
import { classifyMails } from "./replies-ai";
import type { Job } from "./types";

const job = (status: string, company = "Acme Labs S.L.") => ({ id: "1", title: "Data", company, status, archived: false }) as Job;
const mail = (text: string, from = "RRHH <rrhh@acmelabs.com>", date = 1): Mail => ({ id: `${date}`, from, subject: "Tu candidatura", date, text });

describe("respuestas en el correo", () => {
  it("solo envía correos de la empresa, recortados y sin direcciones ni teléfonos", () => {
    expect(companyKey("Acme Labs, S.L.")).toBe("acme labs");
    expect(mentions(job("Aplicado"), mail("Hola"))).toBe(true);
    expect(mentions(job("Aplicado"), mail("Hola", "otra@empresa.com"))).toBe(false);
    const sent = toSend(job("Aplicado"), mail(`Escribe a ana@acme.com o llama al +34 600 11 22 33. ${"x".repeat(3000)}`));
    expect(sent.text).toContain("Escribe a @acme.com o llama al [número].");
    expect(sent.from).toBe("RRHH <@acmelabs.com>");
    expect(sent.text).toHaveLength(1500);
  });
  it("usa lo que dice Gemini, sin ir hacia atrás", async () => {
    const generate = (async () => ({ results: [{ n: 0, status: "Entrevista", quote: "a" }, { n: 1, status: "Rechazado", quote: "b" }, { n: 2, status: "Ninguno", quote: "" }] })) as unknown as Generate;
    const mails = [mail("a"), mail("b", undefined, 2), mail("c", undefined, 3)];
    const statuses = await classifyMails(generate, mails.map((item) => toSend(job("Aplicado"), item)));
    expect(statuses).toEqual({ "1:1": "Entrevista", "1:2": "Rechazado", "1:3": null });
    expect(propose(job("Aplicado"), mails, statuses)?.status).toBe("Rechazado");
    expect(propose(job("Entrevista"), [mails[0]], statuses)).toBeNull();
  });
  it("no se fía de Gemini si la frase no está en el correo o la buena noticia es condicional", async () => {
    const texts = ["Si tu perfil encaja, te llamaremos para una entrevista.", "Hemos recibido tu solicitud.", "¿Puedes el martes para una entrevista?"];
    const quotes = ["te llamaremos para una entrevista", "queremos entrevistarte", "¿Puedes el martes para una entrevista?"];
    const generate = (async () => ({ results: quotes.map((quote, n) => ({ n, status: "Entrevista", quote })) })) as unknown as Generate;
    const statuses = await classifyMails(generate, texts.map((text, n) => toSend(job("Aplicado"), mail(text, undefined, n + 1))));
    expect(Object.values(statuses)).toEqual([null, null, "Entrevista"]);
  });
});
