import { describe, expect, it } from "vitest";
import { applyEmail, mailLink } from "./contact";

describe("correo de contacto", () => {
  it("solo el que pide la candidatura", () => {
    expect(applyEmail("Envía tu CV a rrhh@acme.es.")).toBe("rrhh@acme.es");
    expect(applyEmail("Para ejercer tus derechos sobre tu candidatura escribe a dpo@acme.es")).toBeNull();
    expect(applyEmail("Soporte: hola@acme.es")).toBeNull();
  });
  it("prepara el correo sin enviarlo", () => {
    expect(mailLink("a@b.es", "Candidatura: QA & Test", ["Hola", "Adiós"])).toBe("mailto:a@b.es?subject=Candidatura%3A%20QA%20%26%20Test&body=Hola%0D%0A%0D%0AAdi%C3%B3s");
  });
});
