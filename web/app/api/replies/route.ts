import { dailyLimit, studioRoute, withAiQuota } from "../../../lib/cv/access";
import { StudioError } from "../../../lib/cv/errors";
import { serverGenerate } from "../../../lib/cv/gemini";
import { classifyMails, mailsSchema } from "../../../lib/jobs/replies-ai";

export const maxDuration = 300;

/** Clasifica los extractos con Gemini. No se guardan ni se escriben en el registro. */
export const POST = (request: Request) => studioRoute(async (repo) => {
  const mails = mailsSchema.safeParse((await request.json().catch(() => null))?.mails);
  if (!mails.success) throw new StudioError("Petición no válida.", 400, "invalid");
  return { statuses: await withAiQuota(repo, "replies", dailyLimit(), () => classifyMails(serverGenerate(), mails.data)) };
});
