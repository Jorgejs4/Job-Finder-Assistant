import { dailyLimit, studioRoute } from "../../../../../lib/cv/access";
import { serverGenerate } from "../../../../../lib/cv/gemini";
import { prepareInterview } from "../../../../../lib/cv/interview";
import { gradeAnswer } from "../../../../../lib/cv/practice";

export const maxDuration = 300;
type Context = { params: Promise<{ id: string }> };

/** Sin cuerpo crea las preguntas; con `answer` corrige esa respuesta de la entrevista simulada. */
export const POST = (request: Request, { params }: Context) => studioRoute(async (repo) => {
  const { id } = await params, body = await request.json().catch(() => null) as { question?: unknown; answer?: unknown } | null;
  return body?.answer === undefined
    ? { interview: await prepareInterview(repo, serverGenerate(), id, dailyLimit()) }
    : { feedback: await gradeAnswer(repo, serverGenerate(), id, body, dailyLimit()) };
});
