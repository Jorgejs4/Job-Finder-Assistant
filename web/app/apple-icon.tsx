import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";
export const dynamic = "force-static";

/** El icono del móvil sale del mismo dibujo, a sangre: iOS ya redondea las esquinas. */
export default async function AppleIcon() {
  const svg = await readFile(join(process.cwd(), "app/icon.svg"), "base64");
  // eslint-disable-next-line @next/next/no-img-element
  return new ImageResponse(<div style={{ display: "flex", width: "100%", height: "100%", background: "#2563eb" }}><img alt="" src={`data:image/svg+xml;base64,${svg}`} width={180} height={180} /></div>, size);
}
