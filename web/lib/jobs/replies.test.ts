import { describe, expect, it } from "vitest";
import { companyKey, mailStatus, mentions, repliesFor, type Mail } from "./replies";
import type { Job } from "./types";

const job = (status: string, company = "Acme Labs S.L.") => ({ id: "1", title: "Data", company, status, archived: false }) as Job;
const mail = (text: string, from = "RRHH <rrhh@acmelabs.com>", date = 1): Mail => ({ id: `${date}`, from, subject: "Tu candidatura", date, text });

describe("respuestas en el correo", () => {
  it("reconoce las frases habituales y no confunde un acuse de recibo o un consejo con una cita", () => {
    const cases: [string, string | null][] = [
      ["Lamentamos comunicarte que no seguiremos tras la entrevista.", "Rechazado"],
      ["Hemos decidido continuar con otros candidatos.", "Rechazado"],
      ["The position has been filled.", "Rechazado"],
      ["¿Tienes disponibilidad el jueves para una llamada?", "Entrevista"],
      ["Please complete the online assessment before Monday.", "Entrevista"],
      ["We are delighted to offer you the position.", "Oferta"],
      ["Si tu perfil encaja, te llamaremos para una entrevista.", null],
      ["Cómo preparar tu entrevista de trabajo: 10 trucos.", null],
      ["Tu solicitud se ha enviado correctamente.", null],
    ];
    for (const [text, status] of cases) expect([text, mailStatus("", text)]).toEqual([text, status]);
  });
  it("busca la empresa sin la forma jurídica y en el dominio", () => {
    expect(companyKey("Acme Labs, S.L.")).toBe("acme labs");
    expect(mentions(job("Aplicado"), mail("Hola"))).toBe(true);
    expect(mentions(job("Aplicado"), mail("Hola", "otra@empresa.com"))).toBe(false);
  });
  it("enseña también lo que no reconoce, lo reconocido primero y sin ir hacia atrás", () => {
    const mails = [mail("Nos vemos el miércoles.", undefined, 3), mail("Lamentamos no continuar.", undefined, 2), mail("Nada", "otra@empresa.com", 4)];
    expect(repliesFor(job("Aplicado"), mails).map((r) => [r.mail.id, r.status])).toEqual([["2", "Rechazado"], ["3", null]]);
    expect(repliesFor(job("Entrevista"), [mail("¿Tienes disponibilidad para una entrevista?")])[0].status).toBeNull();
  });
});
