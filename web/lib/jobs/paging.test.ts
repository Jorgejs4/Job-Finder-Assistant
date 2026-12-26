import { expect, it } from "vitest";
import { PARTS, readPart } from "./paging";

/** Tabla simulada que, como la real, nunca entrega más de 1.000 filas. */
function table(ids: string[]) {
  const make = (rows: string[]) => ({
    gte: (_: string, v: string) => make(rows.filter((id) => id >= v)), gt: (_: string, v: string) => make(rows.filter((id) => id > v)), lt: (_: string, v: string) => make(rows.filter((id) => id < v)),
    order: () => make([...rows].sort()), limit: async (n: number) => ({ data: rows.slice(0, Math.min(n, 1000)).map((id) => ({ id })), error: null }),
  });
  return () => make(ids);
}
const uuid = (first: string, n: number) => `${first}0000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

it("entre todas las partes lee cada oferta una sola vez, aunque una pase de 1.000", async () => {
  const ids = [..."0123456789abcdef"].flatMap((first) => Array.from({ length: first === "f" ? 2300 : 3 }, (_, n) => uuid(first, n)));
  const parts = await Promise.all(Array.from({ length: PARTS }, (_, part) => readPart(table(ids), part)));
  expect(parts.flatMap((p) => p.data!.map((row) => row.id)).sort()).toEqual([...ids].sort());
});
it("avisa si una consulta falla en lugar de devolver una lista a medias", async () => {
  const broken = { gte: () => broken, gt: () => broken, lt: () => broken, order: () => broken, limit: async () => ({ data: null, error: { message: "x" } }) };
  expect((await readPart(() => broken, 0)).data).toBeNull();
});
