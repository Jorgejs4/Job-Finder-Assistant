/** Las ofertas se leen en 8 partes según su identificador, que es aleatorio: así cada consulta toca solo sus filas. */
export const PARTS = 8;
const PAGE = 1000;
const edge = (part: number) => `${(part * 2).toString(16)}0000000-0000-0000-0000-000000000000`;

type Result = { data: unknown; error: { code?: string; message: string } | null };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Query = { gte(column: string, value: string): any; gt(column: string, value: string): any };

/** Lee una parte entera, aunque pase de las 1.000 filas que la base de datos entrega por consulta. */
export async function readPart<T extends { id: string }>(query: () => Query, part: number): Promise<{ data: T[] | null; error: Result["error"] }> {
  const rows: T[] = [];
  for (;;) {
    const last = rows.at(-1)?.id;
    let next = last ? query().gt("id", last) : query().gte("id", edge(part));
    if (part < PARTS - 1) next = next.lt("id", edge(part + 1));
    const { data, error } = await (next.order("id").limit(PAGE) as PromiseLike<Result>);
    if (error) return { data: null, error };
    const page = (data || []) as T[];
    rows.push(...page);
    if (page.length < PAGE) return { data: rows, error: null };
  }
}
