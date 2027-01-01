/** Crea el PDF de una versión guardada y lo descarga. */
export async function downloadPdf(documentId: string) {
  // El diseño elegido en el Estudio vale también al solicitar. La carta lo ignora.
  const design = localStorage.getItem("cv-design");
  const response = await fetch(`/api/documents/${documentId}/pdf${design ? `?design=${design}` : ""}`);
  if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || "No se pudo crear el PDF.");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(await response.blob());
  link.download = response.headers.get("content-disposition")?.match(/filename="([^"]+)"/)?.[1] ?? "documento.pdf";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
