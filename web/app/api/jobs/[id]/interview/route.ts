import { dailyLimit, studioRoute } from "../../../../../lib/cv/access";
import { serverGenerate } from "../../../../../lib/cv/gemini";
import { prepareInterview } from "../../../../../lib/cv/interview";

export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };

export const POST = (_request: Request, { params }: Context) => studioRoute(async (repo) =>
  ({ interview: await prepareInterview(repo, serverGenerate(), (await params).id, dailyLimit()) }));
