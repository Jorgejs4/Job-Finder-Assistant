/** Pide a GitHub Actions que lance un proceso del repositorio. Devuelve null si no se pudo contactar. */
export async function launchWorkflow(workflow: string, inputs?: Record<string, string>): Promise<Response | null> {
  const { GITHUB_TOKEN: token, GITHUB_REPO: repo } = process.env;
  if (!token || !repo) throw new Error("Falta configurar GitHub Actions en el servidor.");
  return fetch(`https://api.github.com/repos/${repo}/actions/workflows/${workflow}/dispatches`, {
    method: "POST", headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ ref: "main", ...(inputs && { inputs }) }),
  }).catch(() => null);
}
