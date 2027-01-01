import { dailyLimit, studioRoute } from "../../../../../lib/cv/access";
import { serverGenerate } from "../../../../../lib/cv/gemini";
import { summarizeOffer } from "../../../../../lib/cv/summary";

export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };

export const POST = (_request: Request, { params }: Context) => studioRoute(async (repo) =>
  ({ summary: await summarizeOffer(repo, serverGenerate(), (await params).id, dailyLimit()) }));
