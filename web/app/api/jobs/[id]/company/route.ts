import { dailyLimit, studioRoute } from "../../../../../lib/cv/access";
import { researchCompany } from "../../../../../lib/cv/company";
import { serverGenerate } from "../../../../../lib/cv/gemini";

export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };

export const POST = (_request: Request, { params }: Context) => studioRoute(async (repo) =>
  ({ research: await researchCompany(repo, serverGenerate(), (await params).id, dailyLimit()) }));
