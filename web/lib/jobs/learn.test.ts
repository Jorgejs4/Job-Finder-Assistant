import { describe, expect, it } from "vitest";
import { learningPlan, techKey, type LearnOffer } from "./learn";
import type { Requirement } from "./requirements";

const req = (text: string, extra: Partial<Requirement> = {}): Requirement => ({ text, essential: true, met: false, evidence: "", missing: "", ...extra });
let next = 0;
const offer = (tech: string[], requirements: Requirement[], extra: Partial<LearnOffer> = {}): LearnOffer =>
  ({ id: `j${next}`, title: `Puesto ${next++}`, company: "Acme", tech, requirements, ...extra });
const pick = (skills: { name: string; count: number; essential: number; only: number }[]) => skills.map((s) => [s.name, s.count, s.essential, s.only]);

describe("qué aprender", () => {
  it("une variantes de nombre sin confundir S3, EC2, C++ o C#", () => {
    for (const [a, b] of [["React.js", "react"], ["Node JS", "Node"], ["HTML5", "html"], ["Python 3.11", "Python"], ["Angular v17", "angular"], ["Programación", "programacion"], ["CI/CD", "ci cd"]])
      expect(techKey(a)).toBe(techKey(b));
    for (const [a, b] of [["S3", "S"], ["EC2", "EC"], ["C++", "C#"], ["C++", "C"]]) expect(techKey(a)).not.toBe(techKey(b));
  });
  it("cuenta cada oferta una vez, con el nombre más usado, y pide dos como mínimo", () => {
    const plan = learningPlan([
      offer(["Vue.js", "Vue"], [req("Experiencia con Vue"), req("Vue.js avanzado", { essential: false })]),
      offer(["Vue"], [req("Manejo de Vue", { essential: false })]),
      offer(["Vue", "Rust"], [req("Vue y Rust", { essential: false })]),
    ], []);
    expect(pick(plan.learn)).toEqual([["Vue", 3, 1, 1]]);
    expect(plan.offers).toBe(3);
  });
  it("no repite la misma oferta de dos portales", () => {
    const same = () => offer(["Docker"], [req("Docker")], { title: "Backend Júnior", company: "Acme, S.L." });
    const plan = learningPlan([same(), { ...same(), title: "backend junior", company: "ACME S L" }], []);
    expect([plan.offers, plan.learn]).toEqual([1, []]);
  });
  it("cuenta cada alternativa como único que falta, pero no dos cosas que hacen falta a la vez", () => {
    const tech = ["Java", "Go", "Kafka", "Redis"];
    const one = () => offer(tech, [req("Java o Go"), req("Kafka y Redis", { essential: false })]);
    expect(pick(learningPlan([one(), one()], []).learn)).toEqual([["Go", 2, 2, 2], ["Java", 2, 2, 2], ["Kafka", 2, 0, 0], ["Redis", 2, 0, 0]]);
    const both = () => offer(tech, [req("Java y Go")]);
    expect(pick(learningPlan([both(), both()], []).learn)).toEqual([["Go", 2, 2, 0], ["Java", 2, 2, 0]]);
  });
  it("no es lo único si falta otro requisito imprescindible", () => {
    const one = () => offer(["Docker"], [req("Docker"), req("Inglés C1")]);
    expect(pick(learningPlan([one(), one()], []).learn)).toEqual([["Docker", 2, 2, 0]]);
  });
  it("separa lo que hay que demostrar de lo que hay que aprender", () => {
    const one = () => offer(["React", "Linux", "Terraform"], [
      req("Experiencia con React.js", { missing: "experiencia demostrada", evidence: "Habilidades: React" }),
      req("Administración de Linux", { missing: "experiencia demostrada", evidence: "Curso de Linux" }),
      req("Terraform", { met: true }),
    ]);
    const plan = learningPlan([one(), one()], ["ReactJS"]);
    expect(pick(plan.prove)).toEqual([["Linux", 2, 2, 0], ["React", 2, 2, 0]]);
    expect(plan.learn).toEqual([]);
  });
  it("si lo que falta es concreto, solo cuenta lo que nombra", () => {
    const one = () => offer(["Python", "AWS", "Django"], [req("Python con Django en AWS", { missing: "despliegues en AWS" })]);
    const plan = learningPlan([one(), one()], ["Python"]);
    expect(pick(plan.learn)).toEqual([["AWS", 2, 2, 2]]);
    expect(plan.prove).toEqual([]);
  });
  it("ordena por imprescindible y limita a 12 con 3 ejemplos", () => {
    const tech = Array.from({ length: 15 }, (_, i) => `Herramienta${String.fromCharCode(65 + i)}`);
    const offers = Array.from({ length: 5 }, () => offer(tech, tech.map((name, i) => req(name, { essential: i === 14 }))));
    const plan = learningPlan(offers, []);
    expect(plan.learn).toHaveLength(12);
    expect(plan.learn[0]).toMatchObject({ name: "HerramientaO", count: 5, essential: 5 });
    expect(plan.learn[0].examples).toHaveLength(3);
  });
});
