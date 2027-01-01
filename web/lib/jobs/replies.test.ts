import { describe, expect, it } from "vitest";
import { companyKey, mailStatus, propose, type Mail } from "./replies";
import type { Job } from "./types";

const job = (status: string, company = "Acme Labs S.L.") => ({ id: "1", title: "Data", company, status, archived: false }) as Job;
const mail = (text: string, from = "RRHH <rrhh@acmelabs.com>", date = 1): Mail => ({ id: `${date}`, from, subject: "Tu candidatura", date, text });

describe("respuestas en el correo", () => {
  it("distingue rechazo, entrevista, oferta y acuse de recibo", () => {
    expect(mailStatus("", "Lamentamos comunicarte que no seguiremos tras la entrevista.")).toBe("Rechazado");
    expect(mailStatus("", "We have decided to move forward with other candidates.")).toBe("Rechazado");
    expect(mailStatus("", "Nos gustaría concertar una entrevista contigo.")).toBe("Entrevista");
    expect(mailStatus("", "Nos complace ofrecerte el puesto.")).toBe("Oferta");
    expect(mailStatus("", "Hemos recibido tu CV. Si tu perfil encaja, te llamaremos para una entrevista.")).toBeNull();
    expect(mailStatus("Nuevas ofertas para ti", "Mira estas vacantes.")).toBeNull();
  });
  it("busca la empresa sin la forma jurídica y en el dominio", () => {
    expect(companyKey("Acme Labs, S.L.")).toBe("acme labs");
    expect(propose(job("Aplicado"), [mail("¿Tienes hueco para una entrevista?")])?.status).toBe("Entrevista");
    expect(propose(job("Aplicado"), [mail("Entrevista", "otra@empresa.com")])).toBeNull();
  });
  it("nunca propone ir hacia atrás y usa el correo más reciente", () => {
    expect(propose(job("Entrevista"), [mail("Confirmamos la entrevista")])).toBeNull();
    expect(propose(job("Aplicado"), [mail("Confirmamos la entrevista"), mail("Lamentamos no continuar", undefined, 2)])?.status).toBe("Rechazado");
  });
});
