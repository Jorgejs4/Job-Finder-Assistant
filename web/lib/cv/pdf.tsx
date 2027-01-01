import path from "node:path";
import { Document, Font, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { ReactNode } from "react";
import type { StudioJob } from "./repository";
import type { BaseCv, CvContent, DocKind, Language, LetterContent } from "./types";

const font = (file: string) => path.join(process.cwd(), "assets", "fonts", file);
Font.register({ family: "Inter", fonts: [{ src: font("Inter_400Regular.ttf") }, { src: font("Inter_600SemiBold.ttf"), fontWeight: 600 }] });
// Sin guiones automáticos: partirían palabras que buscan los filtros de selección.
Font.registerHyphenationCallback((word) => [word]);

const BLUE = "#1e40af";
const s = StyleSheet.create({
  page: { fontFamily: "Inter", fontSize: 9.5, lineHeight: 1.45, color: "#1f2937", paddingVertical: 36, paddingHorizontal: 42 },
  header: { flexDirection: "row", justifyContent: "space-between", borderBottomWidth: 1.5, borderBottomColor: BLUE, paddingBottom: 12, marginBottom: 4 },
  name: { fontSize: 20, fontWeight: 600, lineHeight: 1.2, color: "#111827" },
  muted: { color: "#4b5563" },
  photo: { width: 64, height: 64, borderRadius: 32, objectFit: "cover", marginLeft: 16 },
  title: { fontSize: 10, fontWeight: 600, color: BLUE, textTransform: "uppercase", letterSpacing: 0.6, borderBottomWidth: 0.75, borderBottomColor: "#dbeafe", paddingBottom: 2, marginTop: 12, marginBottom: 6 },
  item: { marginBottom: 8 },
  row: { flexDirection: "row", justifyContent: "space-between" },
  strong: { fontWeight: 600, color: "#111827" },
  bullet: { flexDirection: "row", marginTop: 2 },
  dot: { width: 10 },
  grow: { flex: 1 },
  paragraph: { marginBottom: 10, fontSize: 10.5, lineHeight: 1.6 },
});

export const DESIGNS = ["clasico", "compacto", "sobrio"] as const;
export type Design = (typeof DESIGNS)[number];
/** Cambios sobre el diseño clásico. El sobrio va sin color ni foto, para filtros automáticos. */
const DARK = "#111827";
const DESIGN: Record<Design, Partial<Record<keyof typeof s, object>>> = {
  clasico: {},
  compacto: { page: { fontSize: 8.5, lineHeight: 1.3, paddingVertical: 24, paddingHorizontal: 30 }, name: { fontSize: 16 }, title: { fontSize: 9, marginTop: 7, marginBottom: 3 }, item: { marginBottom: 4 }, bullet: { marginTop: 0 } },
  sobrio: { header: { borderBottomColor: DARK, justifyContent: "center", textAlign: "center" }, title: { color: DARK, borderBottomColor: DARK } },
};

const LABELS = {
  es: { summary: "Perfil profesional", experience: "Experiencia laboral", education: "Formación", skills: "Habilidades", projects: "Proyectos relevantes", closing: "Atentamente,", locale: "es-ES" },
  en: { summary: "Professional summary", experience: "Work experience", education: "Education", skills: "Skills", projects: "Projects", closing: "Kind regards,", locale: "en-GB" },
} as const;


function Header({ base, photo, st = s }: { base: Pick<BaseCv, "name" | "contact">; photo?: Uint8Array | null; st?: typeof s }) {
  return (
    <View style={st.header}>
      <View style={st.grow}>
        <Text style={st.name}>{base.name}</Text>
        {base.contact ? <Text style={[st.muted, { marginTop: 4 }]}>{base.contact}</Text> : null}
      </View>
      {photo ? <Image style={st.photo} src={{ data: Buffer.from(photo), format: photo[0] === 0x89 ? "png" : "jpg" }} /> : null}
    </View>
  );
}

function CvDocument({ cv, language, photo, design }: { cv: CvContent; language: Language; photo: Uint8Array | null; design: Design }) {
  const label = LABELS[language];
  const st = Object.fromEntries(Object.entries(s).map(([key, style]) => [key, { ...style, ...DESIGN[design][key as keyof typeof s] }])) as typeof s;
  const Title = ({ children }: { children: ReactNode }) => <Text style={st.title} minPresenceAhead={40}>{children}</Text>;
  return (
    <Document title={`CV ${cv.name}`} author={cv.name} language={language}>
      <Page size="A4" style={st.page}>
        <Header base={cv} photo={design === "sobrio" ? null : photo} st={st} />
        {cv.summary ? <><Title>{label.summary}</Title><Text>{cv.summary}</Text></> : null}
        {cv.experience.length ? <Title>{label.experience}</Title> : null}
        {cv.experience.map((e) => (
          <View key={e.id} style={st.item}>
            <View style={st.row} minPresenceAhead={30}>
              <Text style={[st.strong, st.grow]}>{e.role}</Text>
              <Text style={st.muted}>{e.period}</Text>
            </View>
            {e.company ? <Text style={st.muted}>{e.company}</Text> : null}
            {e.bullets.map((b, i) => (
              <View key={i} style={st.bullet} wrap={false}><Text style={st.dot}>•</Text><Text style={st.grow}>{b}</Text></View>
            ))}
          </View>
        ))}
        {cv.skills.length ? <Title>{label.skills}</Title> : null}
        {cv.skills.map((g, i) => (
          <Text key={i} style={{ marginBottom: 2 }}>
            {g.category ? <Text style={st.strong}>{g.category}: </Text> : null}{g.items.join(", ")}
          </Text>
        ))}
        {cv.projects.length ? <Title>{label.projects}</Title> : null}
        {cv.projects.map((p) => (
          <View key={p.id} style={st.item}><Text style={st.strong} minPresenceAhead={20}>{p.name}</Text>{p.description ? <Text>{p.description}</Text> : null}</View>
        ))}
        {cv.education.length ? <Title>{label.education}</Title> : null}
        {cv.education.map((e) => (
          <View key={e.id} style={st.item} wrap={false}>
            <View style={st.row}><Text style={[st.strong, st.grow]}>{e.degree}</Text><Text style={st.muted}>{e.year}</Text></View>
            {e.institution ? <Text style={st.muted}>{e.institution}</Text> : null}
          </View>
        ))}
      </Page>
    </Document>
  );
}

export const renderCvPdf = (cv: CvContent, language: Language, photo: Uint8Array | null, design: Design = "clasico"): Promise<Buffer> =>
  renderToBuffer(<CvDocument cv={cv} language={language} photo={photo} design={design} />);

export function renderLetterPdf(letter: LetterContent, base: BaseCv, job: StudioJob, language: Language): Promise<Buffer> {
  const label = LABELS[language];
  const date = new Date().toLocaleDateString(label.locale, { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Madrid" });
  return renderToBuffer(
    <Document title={`${base.name} - ${job.title}`} author={base.name} language={language}>
      <Page size="A4" style={s.page}>
        <Header base={base} />
        <Text style={[s.muted, { marginTop: 14 }]}>{date}</Text>
        <View style={{ marginVertical: 14 }}><Text style={s.strong}>{job.company}</Text><Text style={s.muted}>{job.title}</Text></View>
        {letter.paragraphs.map((p, i) => <Text key={i} style={s.paragraph}>{p}</Text>)}
        <View wrap={false} style={{ marginTop: 8 }}><Text>{label.closing}</Text><Text style={[s.strong, { marginTop: 10 }]}>{base.name}</Text></View>
      </Page>
    </Document>,
  );
}

export function pdfFileName(kind: DocKind, company: string): string {
  const safe = company.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
  return `${kind === "cv" ? "CV" : "Carta"}-${safe || "oferta"}.pdf`;
}
