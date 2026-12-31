import { dailyLimit, studioRoute } from "../../../../../lib/cv/access";
import { listAnswers, prepareAnswers } from "../../../../../lib/cv/answers";
import { serverGenerate } from "../../../../../lib/cv/gemini";

export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };

export const GET = (_request: Request, { params }: Context) => studioRoute(async (repo) =>
  ({ answers: await listAnswers(repo, (await params).id) }));

export const POST = (request: Request, { params }: Context) => studioRoute(async (repo) => {
  const body = await request.json().catch(() => null) as { question?: unknown } | null;
  return { answers: await prepareAnswers(repo, serverGenerate(), (await params).id, dailyLimit(), body?.question) };
});
