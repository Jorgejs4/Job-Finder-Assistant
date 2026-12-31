const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const APPLY = /\b(cv|curr[ií]cul\w*|resume|candidatura|solicitud|apply|application)\b/i;
const LEGAL = /protecci[oó]n de datos|privacidad|privacy|derechos|rgpd|gdpr/i;

/** El correo al que la oferta pide mandar el CV. El de un aviso legal no cuenta. */
export function applyEmail(text: string): string | null {
  for (const match of text.matchAll(EMAIL)) {
    const around = text.slice(Math.max(0, match.index - 160), match.index);
    if (APPLY.test(around) && !LEGAL.test(around)) return match[0];
  }
  return null;
}

/** Abre tu programa de correo con el mensaje escrito. No envía nada. */
export const mailLink = (to: string, subject: string, paragraphs: string[]) =>
  `mailto:${encodeURIComponent(to).replace("%40", "@")}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(paragraphs.join("\r\n\r\n"))}`;
