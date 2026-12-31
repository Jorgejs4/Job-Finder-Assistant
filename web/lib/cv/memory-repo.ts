import type { BaseRow, DocRow, NewDoc, StudioJob, StudioRepo } from "./repository";
import { StudioError } from "./errors";

/** Repositorio en memoria para las pruebas. */
export class MemoryRepo implements StudioRepo {
  bases: BaseRow[] = [];
  docs: DocRow[] = [];
  jobs: StudioJob[] = [];
  analyses = new Map<string, Record<string, unknown>>();
  files = new Map<string, Uint8Array>();
  usage: string[] = [];
  outcomes: string[] = [];
  profilePath: string | null = null;
  private next = 1;
  private id = () => `id-${this.next++}`;

  async getBase(status: "draft" | "confirmed") { return structuredClone(this.bases.find((b) => b.status === status) ?? null); }
  async saveDraft(patch: Partial<BaseRow> & Pick<BaseRow, "content">) {
    let row = this.bases.find((b) => b.status === "draft");
    if (!row) this.bases.push((row = { id: this.id(), status: "draft", confirmed_facts: [], photo_path: null, source_path: null, content: patch.content }));
    return structuredClone(Object.assign(row, patch));
  }
  async confirmBase(id: string) {
    const row = this.bases.find((b) => b.id === id && b.status === "draft");
    if (!row) throw new StudioError("no", 404, "not_found");
    this.bases.filter((b) => b.status === "confirmed").forEach((b) => { b.status = "archived"; });
    row.status = "confirmed";
    return structuredClone(row);
  }
  async updateBase(id: string, patch: Partial<BaseRow>) { Object.assign(this.bases.find((b) => b.id === id)!, patch); }
  async getProfileCvPath() { return this.profilePath; }
  async getJob(id: string) { return this.jobs.find((j) => j.id === id) ?? null; }
  async getAnalysis(jobId: string) { return structuredClone(this.analyses.get(jobId) ?? {}); }
  async saveAnalysis(jobId: string, patch: Record<string, unknown>) { this.analyses.set(jobId, { ...this.analyses.get(jobId), ...structuredClone(patch) }); }
  async listDocs(jobId: string) { return structuredClone(this.docs.filter((d) => d.job_id === jobId).sort((a, b) => b.version - a.version)); }
  async getDoc(id: string) { return structuredClone(this.docs.find((d) => d.id === id) ?? null); }
  async insertDoc(doc: NewDoc) {
    if (this.docs.some((d) => d.job_id === doc.job_id && d.kind === doc.kind && d.version === doc.version))
      throw new StudioError("conflicto", 409, "version_conflict");
    const row = { ...structuredClone(doc), id: this.id(), created_at: new Date().toISOString() };
    this.docs.push(row);
    return row;
  }
  async reserveUsage(operation: string, limit: number) {
    if (this.usage.length >= limit) return null;
    this.usage.push(operation);
    return this.id();
  }
  async finishUsage(_id: string, outcome: string) { this.outcomes.push(outcome); }
  async upload(name: string, bytes: Uint8Array) { this.files.set(name, bytes); return name; }
  async download(path: string) { return this.files.get(path)!; }
}
