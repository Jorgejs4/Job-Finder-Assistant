import type { ReactNode } from "react";
import { themeScript } from "../lib/theme-script";
import "./globals.css";
import "./panel/panel.css";

export default function RootLayout({ children }: { children: ReactNode }) {
  return <html lang="es" suppressHydrationWarning>
    <head><script dangerouslySetInnerHTML={{ __html: themeScript }} /></head>
    <body>{children}</body>
  </html>;
}
