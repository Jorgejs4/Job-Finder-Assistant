import { expect, it } from "vitest";
import { applicationEntry } from "./follow-up";
import { responses } from "./responses";
import type { Job } from "./types";

const job = (id: string, status: Job["status"], source = "Indeed") => ({ id, status, source }) as Job;

it("cuenta respuestas solo de lo enviado", () => {
  const jobs = [job("a", "Aplicado"), job("b", "Entrevista"), job("c", "Rechazado", "LinkedIn"), job("d", "Rechazado"), job("e", "Interesado")];
  const result = responses(jobs, { b: { role: "Data Analyst" }, c: { applied_at: "2027-01-01" } });
  expect(result.sources).toEqual([{ name: "LinkedIn", sent: 1, replied: 1 }, { name: "Indeed", sent: 2, replied: 1 }]);
  expect(result.roles.find((row) => row.name === "Data Analyst")).toEqual({ name: "Data Analyst", sent: 1, replied: 1 });
});

it("un rechazo conserva que se envió y volver atrás lo borra", () => {
  expect(applicationEntry({ status: "Aplicado" }, "t").applied_at).toBe("t");
  expect(applicationEntry({ status: "Rechazado" })).not.toHaveProperty("applied_at");
  expect(applicationEntry({ status: "Interesado" }).applied_at).toBeNull();
});
