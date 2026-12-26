import { dailyLimit, studioRoute } from "../../../../../lib/cv/access";
import { serverGenerate } from "../../../../../lib/cv/gemini";
import { confirmFact, getStudio, runAction } from "../../../../../lib/cv/service";

export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };

export const GET = (_request: Request, { params }: Context) => studioRoute(async (repo) => getStudio(repo, (await params).id));

export const POST = (request: Request, { params }: Context) => studioRoute(async (repo) => {
  const { id } = await params;
  const body = await request.json().catch(() => null);
  if (body?.action === "confirm_fact") {
    await confirmFact(repo, body.fact);
    return getStudio(repo, id);
  }
  return { document: await runAction(repo, serverGenerate(), id, body, dailyLimit()) };
});
