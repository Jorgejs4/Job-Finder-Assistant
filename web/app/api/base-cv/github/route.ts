import { dailyLimit, studioRoute } from "../../../../lib/cv/access";
import { serverGenerate } from "../../../../lib/cv/gemini";
import { proposeRepos } from "../../../../lib/cv/repos";

export const maxDuration = 300;

export const POST = (request: Request) => studioRoute(async (repo) =>
  proposeRepos(repo, serverGenerate(), (await request.json().catch(() => null))?.username, dailyLimit()));
