import { studioRoute } from "../../../../../lib/cv/access";
import { DESIGNS, pdfFileName, renderCvPdf, renderLetterPdf } from "../../../../../lib/cv/pdf";
import { loadPrintable } from "../../../../../lib/cv/service";
import type { CvContent, LetterContent } from "../../../../../lib/cv/types";

export const GET = (request: Request, { params }: { params: Promise<{ id: string }> }) => studioRoute(async (repo) => {
  const doc = await loadPrintable(repo, (await params).id);
  const asked = new URL(request.url).searchParams.get("design"), design = DESIGNS.find((name) => name === asked);
  const pdf = doc.kind === "cv"
    ? await renderCvPdf(doc.content as CvContent, doc.language, doc.photo, design)
    : await renderLetterPdf(doc.content as LetterContent, doc.base, doc.job, doc.language);
  return new Response(new Uint8Array(pdf), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `attachment; filename="${pdfFileName(doc.kind, doc.job.company)}"`,
      "cache-control": "private, no-store",
    },
  });
});
