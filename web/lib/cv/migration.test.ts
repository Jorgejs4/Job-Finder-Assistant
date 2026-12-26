import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { beforeAll, describe, expect, it } from "vitest";

const A = "00000000-0000-0000-0000-00000000000a";
const B = "00000000-0000-0000-0000-00000000000b";
const JOB = "00000000-0000-0000-0000-0000000000f1";
const sql = (name: string) => readFileSync(new URL(`../../../migrations/${name}`, import.meta.url), "utf8");
let db: PGlite;

async function as(user: string, query: string, params: unknown[] = []) {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('test.uid', $1, true)", [user]);
    await tx.exec("set local role authenticated");
    return (await tx.query<any>(query, params)).rows;
  });
}

beforeAll(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth; create schema storage;
    create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create table storage.buckets(id text primary key, name text, public boolean);
    create table storage.objects(bucket_id text, name text);
    create function storage.foldername(text) returns text[] language sql as $$ select string_to_array($1, '/') $$;
    grant usage on schema auth, public to anon, authenticated;
    alter default privileges in schema public grant all on tables to anon, authenticated;`);
  await db.exec(sql("001_multitenant.sql").replace("create extension if not exists pgcrypto;", ""));
  // Las tablas nuevas de Supabase ya no reciben permisos por defecto: la migración debe concederlos.
  await db.exec("alter default privileges in schema public revoke all on tables from anon, authenticated;");
  await db.exec(sql("002_cv_studio.sql"));
  await db.exec(sql("002_cv_studio.sql"));
  await db.exec(`insert into auth.users values ('${A}'), ('${B}');
    insert into public.user_profiles(id) values ('${A}'), ('${B}');
    insert into public.jobs(id, user_id, canonical_url) values ('${JOB}', '${A}', 'https://x');`);
}, 60000);

const draft = (facts: string[], path: string | null) =>
  as(A, "insert into base_cvs(content, confirmed_facts, source_path) values ('{}', $1, $2) returning id", [JSON.stringify(facts), path]).then((r) => r[0].id as string);

describe("002_cv_studio", () => {
  let baseId: string;
  it("confirma un CV, archiva el anterior y conserva los hechos", async () => {
    await as(A, "select confirm_base_cv($1)", [await draft(["uno"], "a/1.pdf")]);
    baseId = await draft(["dos"], "a/2.pdf");
    await as(A, "select confirm_base_cv($1)", [baseId]);
    const rows = await as(A, "select id, status, confirmed_facts from base_cvs order by status");
    expect(rows.map((r) => r.status)).toEqual(["archived", "confirmed"]);
    expect([...rows[1].confirmed_facts].sort()).toEqual(["dos", "uno"]);
    expect((await as(A, "select cv_path from user_profiles"))[0].cv_path).toBe("a/2.pdf");
  });
  it("aísla los datos de cada usuario", async () => {
    expect(await as(B, "select * from base_cvs")).toEqual([]);
    await expect(as(B, "select confirm_base_cv($1)", [baseId])).rejects.toThrow();
  });
  it("mantiene inmutables las versiones y su número único", async () => {
    const add = () => as(A, "insert into job_documents(job_id, kind, version, language, content, origin, base_cv_id) values ($1,'cv',1,'es','{}','gemini',$2)", [JOB, baseId]);
    await add();
    await expect(add()).rejects.toMatchObject({ code: "23505" });
    await expect(as(A, "update job_documents set version = 9")).rejects.toMatchObject({ code: "42501" });
    await expect(as(A, "delete from job_documents")).rejects.toMatchObject({ code: "42501" });
    expect((await as(A, "select version from job_documents"))[0].version).toBe(1);
  });
  it("respeta el límite diario y no deja borrar el uso", async () => {
    const reserve = () => as(A, "select reserve_ai_usage('cv', 2) as id").then((r) => r[0].id);
    const first = await reserve();
    expect(first).toBeTruthy();
    await reserve();
    await expect(as(A, "delete from ai_usage")).rejects.toMatchObject({ code: "42501" });
    expect(await reserve()).toBeNull();
    await as(B, "select finish_ai_usage($1, 'x')", [first]);
    expect((await as(A, "select outcome from ai_usage where id = $1", [first]))[0].outcome).toBe("pending");
  });
});
