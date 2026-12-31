import type { SupabaseClient } from "@supabase/supabase-js";
import { StudioError } from "./errors";
import type { BaseCv, Claim, CvContent, DocKind, Language, LetterContent, Origin } from "./types";

export type Fact = { value: string; context: string };
export type BaseRow = {
  id: string; status: "draft" | "confirmed" | "archived"; content: BaseCv;
  confirmed_facts: Fact[]; photo_path: string | null; source_path: string | null;
};
export type NewDoc = {
  job_id: string; kind: DocKind; version: number; language: Language; content: CvContent | LetterContent;
  claims: Claim[]; missing_skills: string[]; origin: Origin; instruction: string | null;
  parent_id: string | null; base_cv_id: string; offer_text: string;
};
export type DocRow = NewDoc & { id: string; created_at: string };
export type StudioJob = { id: string; title: string; company: string; description: string; tech: string[] };

export interface StudioRepo {
  getBase(status: "draft" | "confirmed"): Promise<BaseRow | null>;
  saveDraft(patch: Partial<BaseRow> & Pick<BaseRow, "content">): Promise<BaseRow>;
  confirmBase(id: string): Promise<BaseRow>;
  updateBase(id: string, patch: Partial<Pick<BaseRow, "confirmed_facts" | "photo_path">>): Promise<void>;
  getProfileCvPath(): Promise<string | null>;
  getJob(id: string): Promise<StudioJob | null>;
  getAnalysis(jobId: string): Promise<Record<string, unknown>>;
  /** Añade o sustituye esas claves del análisis de la oferta, sin tocar el resto. */
  saveAnalysis(jobId: string, patch: Record<string, unknown>): Promise<void>;
  /** De la versión más reciente a la más antigua. */
  listDocs(jobId: string): Promise<DocRow[]>;
  getDoc(id: string): Promise<DocRow | null>;
  insertDoc(doc: NewDoc): Promise<DocRow>;
  reserveUsage(operation: string, limit: number): Promise<string | null>;
  finishUsage(id: string, outcome: string): Promise<void>;
  /** Guarda un archivo privado y devuelve su ruta. */
  upload(name: string, bytes: Uint8Array, contentType: string): Promise<string>;
  download(path: string): Promise<Uint8Array>;
}

const BUCKET = "cv-files";
const BASE = "id,status,content,confirmed_facts,photo_path,source_path";
const DOC = "id,job_id,kind,version,language,content,claims,missing_skills,origin,instruction,parent_id,base_cv_id,offer_text,created_at";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type DbError = { code?: string } | null;
function check(error: DbError, operation: string) {
  if (!error) return;
  if (error.code === "23505") throw new StudioError("Hay una versión más reciente. Recarga antes de guardar.", 409, "version_conflict");
  if (error.code === "P0002") throw new StudioError("No se encontró el borrador.", 404, "not_found");
  console.error("[cv-studio] Error de base de datos", { operation, code: error.code });
  throw new StudioError("No se pudo acceder a tus datos. Inténtalo de nuevo.", 500, "database");
}

/** Usa la sesión del usuario: la base de datos aplica además sus propias reglas de acceso. */
export class SupabaseRepo implements StudioRepo {
  constructor(private readonly db: SupabaseClient, private readonly userId: string) {}

  async getBase(status: "draft" | "confirmed") {
    const { data, error } = await this.db.from("base_cvs").select(BASE).eq("user_id", this.userId).eq("status", status).maybeSingle();
    check(error, "leer CV base");
    return data as BaseRow | null;
  }
  async saveDraft(patch: Partial<BaseRow> & Pick<BaseRow, "content">) {
    const draft = await this.getBase("draft");
    const row = { content: patch.content, confirmed_facts: patch.confirmed_facts, photo_path: patch.photo_path, source_path: patch.source_path };
    const query = draft
      ? this.db.from("base_cvs").update(row).eq("user_id", this.userId).eq("id", draft.id)
      : this.db.from("base_cvs").insert({ ...row, user_id: this.userId, status: "draft" });
    const { data, error } = await query.select(BASE).single();
    check(error, "guardar borrador");
    return data as BaseRow;
  }
  async confirmBase(id: string) {
    const { data, error } = await this.db.rpc("confirm_base_cv", { p_id: id });
    check(error, "confirmar CV base");
    return (Array.isArray(data) ? data[0] : data) as BaseRow;
  }
  async updateBase(id: string, patch: Partial<Pick<BaseRow, "confirmed_facts" | "photo_path">>) {
    const { error } = await this.db.from("base_cvs").update(patch).eq("user_id", this.userId).eq("id", id);
    check(error, "actualizar CV base");
  }
  async getProfileCvPath() {
    const { data, error } = await this.db.from("user_profiles").select("cv_path,preferences").eq("id", this.userId).maybeSingle();
    check(error, "leer perfil");
    const path = data?.cv_path || data?.preferences?.cv_path;
    return typeof path === "string" && path.startsWith(`${this.userId}/`) ? path : null;
  }
  async getJob(id: string) {
    if (!UUID.test(id)) return null;
    const { data, error } = await this.db.from("jobs").select("id,title,company,description,analysis").eq("user_id", this.userId).eq("id", id).maybeSingle();
    check(error, "leer oferta");
    if (!data) return null;
    const tech = Array.isArray(data.analysis?.tech_stack) ? data.analysis.tech_stack.map(String) : [];
    return { id: data.id, title: data.title, company: data.company, description: data.description ?? "", tech };
  }
  async getAnalysis(jobId: string) {
    const { data, error } = await this.db.from("jobs").select("analysis").eq("user_id", this.userId).eq("id", jobId).maybeSingle();
    check(error, "leer análisis");
    if (!data) throw new StudioError("No se encontró la oferta.", 404, "not_found");
    return (data.analysis ?? {}) as Record<string, unknown>;
  }
  async saveAnalysis(jobId: string, patch: Record<string, unknown>) {
    const analysis = { ...await this.getAnalysis(jobId), ...patch };
    const { error } = await this.db.from("jobs").update({ analysis }).eq("user_id", this.userId).eq("id", jobId);
    check(error, "guardar análisis");
  }
  async listDocs(jobId: string) {
    const { data, error } = await this.db.from("job_documents").select(DOC).eq("user_id", this.userId).eq("job_id", jobId).order("version", { ascending: false });
    check(error, "listar documentos");
    return (data ?? []) as DocRow[];
  }
  async getDoc(id: string) {
    if (!UUID.test(id)) return null;
    const { data, error } = await this.db.from("job_documents").select(DOC).eq("user_id", this.userId).eq("id", id).maybeSingle();
    check(error, "leer documento");
    return data as DocRow | null;
  }
  async insertDoc(doc: NewDoc) {
    const { data, error } = await this.db.from("job_documents").insert({ ...doc, user_id: this.userId }).select(DOC).single();
    check(error, "guardar documento");
    return data as DocRow;
  }
  async reserveUsage(operation: string, limit: number) {
    const { data, error } = await this.db.rpc("reserve_ai_usage", { p_operation: operation, p_limit: limit });
    check(error, "reservar uso");
    return data as string | null;
  }
  async finishUsage(id: string, outcome: string) {
    const { error } = await this.db.rpc("finish_ai_usage", { p_id: id, p_outcome: outcome });
    if (error) console.error("[cv-studio] No se pudo registrar el uso", { code: error.code });
  }
  async upload(name: string, bytes: Uint8Array, contentType: string) {
    const path = `${this.userId}/${name}`;
    const { error } = await this.db.storage.from(BUCKET).upload(path, bytes, { contentType, upsert: false });
    if (error) throw new StudioError("No se pudo guardar el archivo.", 502, "storage");
    return path;
  }
  async download(path: string) {
    const { data, error } = await this.db.storage.from(BUCKET).download(path);
    if (error || !data) throw new StudioError("No se pudo leer el archivo.", 502, "storage");
    return new Uint8Array(await data.arrayBuffer());
  }
}
