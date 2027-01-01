// Prueba la web con datos inventados y solo imprime lo que falla. Antes: npx next build (ver README.md).
const { spawn, spawnSync } = require("child_process");
const mock = spawn("node", [`${__dirname}/mock.js`], { stdio: "inherit" });
const web = spawn("node", [require.resolve("next/dist/bin/next"), "start", "-p", "3000"], { cwd: `${__dirname}/..`, stdio: "ignore" });
const run = (file) => spawnSync("node", [`${__dirname}/${file}`], { stdio: "inherit", timeout: 600000 }).status === 0;
(async () => {
  let up = false;
  for (let i = 0; i < 60 && !up; i++) up = await fetch("http://localhost:3000/login").then(() => true, () => new Promise((r) => setTimeout(r, 500, false)));
  // click.js puede fallar por una carrera de la propia prueba: se repite una vez.
  const ok = up && [run("tour.js"), run("click.js") || run("click.js")].every(Boolean);
  console.log(ok ? "QA: todo bien" : "QA: HAY FALLOS (capturas en web/qa/out)");
  mock.kill(); web.kill();
  process.exit(ok ? 0 : 1);
})();
