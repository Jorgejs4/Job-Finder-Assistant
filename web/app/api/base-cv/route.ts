import { dailyLimit, studioRoute } from "../../../lib/cv/access";
import { importCv, importStoredCv, saveDraft } from "../../../lib/cv/base-service";
import { StudioError } from "../../../lib/cv/errors";
import { serverGenerate } from "../../../lib/cv/gemini";

export const maxDuration = 300;

export const GET = () => studioRoute(async (repo) => ({
  confirmed: await repo.getBase("confirmed"),
  draft: await repo.getBase("draft"),
  hasStoredCv: !!(await repo.getProfileCvPath()),
}));

/** Con archivo, sube y convierte un CV. Sin archivo, convierte el que ya estaba guardado. */
export const POST = (request: Request) => studioRoute(async (repo) => {
  if (!request.headers.get("content-type")?.includes("multipart/form-data"))
    return importStoredCv(repo, serverGenerate(), dailyLimit());
  const file = (await request.formData()).get("file");
  if (!(file instanceof File)) throw new StudioError("Elige un archivo.", 400, "file_missing");
  return importCv(repo, serverGenerate(), { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) }, dailyLimit());
});

export const PUT = (request: Request) => studioRoute(async (repo) => ({
  draft: await saveDraft(repo, await request.json().catch(() => null)),
}));
