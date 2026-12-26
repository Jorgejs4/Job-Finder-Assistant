import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

const css = ["globals.css", "panel/panel.css"].map((file) => readFileSync(new URL(`../app/${file}`, import.meta.url), "utf8")).join("\n");
const tokens = (selector: string) => [...css.slice(css.indexOf(selector)).split("}")[0].matchAll(/(--[\w-]+):/g)].map((match) => match[1]).sort();

it("cada color tiene valor de día y de noche, y no se usa ninguno sin definir", () => {
  const day = tokens(":root{");
  expect(day.length).toBeGreaterThan(0);
  expect(tokens(":root[data-theme=dark]{")).toEqual(day);
  expect([...css.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1]).filter((name) => !day.includes(name))).toEqual([]);
});
