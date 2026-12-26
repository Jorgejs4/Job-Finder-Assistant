import { studioRoute } from "../../../../lib/cv/access";
import { imageType, setPhoto } from "../../../../lib/cv/base-service";
import { StudioError } from "../../../../lib/cv/errors";

export const GET = () => studioRoute(async (repo) => {
  const path = (await repo.getBase("draft") ?? await repo.getBase("confirmed"))?.photo_path;
  if (!path) throw new StudioError("No hay foto.", 404, "not_found");
  const bytes = await repo.download(path);
  return new Response(Buffer.from(bytes), {
    headers: { "content-type": imageType(bytes) === "png" ? "image/png" : "image/jpeg", "cache-control": "private, no-store" },
  });
});

export const POST = (request: Request) => studioRoute(async (repo) => {
  const file = (await request.formData()).get("file");
  if (!(file instanceof File)) throw new StudioError("Elige una foto.", 400, "file_missing");
  await setPhoto(repo, new Uint8Array(await file.arrayBuffer()));
  return { ok: true };
});

export const DELETE = () => studioRoute(async (repo) => {
  await setPhoto(repo, null);
  return { ok: true };
});
