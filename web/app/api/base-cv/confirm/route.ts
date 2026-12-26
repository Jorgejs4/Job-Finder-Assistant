import { studioRoute } from "../../../../lib/cv/access";
import { confirmBase } from "../../../../lib/cv/base-service";

export const POST = () => studioRoute(async (repo) => ({ confirmed: await confirmBase(repo) }));
