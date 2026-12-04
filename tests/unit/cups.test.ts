import { describe, it, expect } from "vitest";
import { assignCups, compareGroupStage, type GroupStageRecord } from "@/lib/tournament/cups";

function rec(over: Partial<GroupStageRecord> & Pick<GroupStageRecord, "teamId" | "rank">): GroupStageRecord {
  return { played: 3, points: 6, goalDiff: 0, goalsFor: 5, fairPlayPoints: 0, ...over };
}

describe("assignCups — 16 grupos de 4 (formato del torneo)", () => {
  const records: GroupStageRecord[] = [];
  for (let g = 0; g < 16; g++) {
    for (let r = 1; r <= 4; r++) {
      records.push(
        rec({
          teamId: `g${String(g).padStart(2, "0")}-r${r}`,
          rank: r,
          points: (5 - r) * 3 - g, // que varíe entre grupos
          goalDiff: (5 - r) * 2 - g,
        }),
      );
    }
  }

  const cups = assignCups(records, ["ORO", "PLATA", "BRONCE", "MADERA"]);

  it("crea 4 copas de 16", () => {
    expect(cups).toHaveLength(4);
    expect(cups.every((c) => c.seeds.length === 16)).toBe(true);
  });

  it("cada equipo cae en una sola copa", () => {
    const all = cups.flatMap((c) => c.seeds);
    expect(new Set(all).size).toBe(64);
  });

  it("Oro = todos los 1º, Madera = todos los 4º", () => {
    expect(cups[0]!.seeds.every((id) => id.endsWith("-r1"))).toBe(true);
    expect(cups[3]!.seeds.every((id) => id.endsWith("-r4"))).toBe(true);
  });

  it("los 16 equipos de una copa vienen de 16 grupos distintos (sin revancha posible)", () => {
    for (const cup of cups) {
      const groups = cup.seeds.map((id) => id.split("-")[0]);
      expect(new Set(groups).size).toBe(16);
    }
  });

  it("la siembra respeta el rendimiento en grupos (mejor primero)", () => {
    for (const cup of cups) {
      const seededRecords = cup.seeds.map((id) => records.find((r) => r.teamId === id)!);
      for (let i = 1; i < seededRecords.length; i++) {
        expect(compareGroupStage(seededRecords[i - 1]!, seededRecords[i]!)).toBeLessThanOrEqual(0);
      }
    }
  });
});

describe("assignCups — promoción cruzada (14 grupos de 4, 56 equipos, no potencia de 2)", () => {
  const records: GroupStageRecord[] = [];
  for (let g = 0; g < 14; g++) {
    for (let r = 1; r <= 4; r++) {
      records.push(
        rec({
          teamId: `g${String(g).padStart(2, "0")}-r${r}`,
          rank: r,
          points: (5 - r) * 3 - g, // que varíe entre grupos, igual que el describe de arriba
          goalDiff: (5 - r) * 2 - g,
        }),
      );
    }
  }

  const cups = assignCups(records, ["ORO", "PLATA", "BRONCE", "MADERA"], [2, 4, 6]);

  it("da copas de 16/16/16/8 — las cuatro son potencia de 2", () => {
    expect(cups.map((c) => c.seeds.length)).toEqual([16, 16, 16, 8]);
  });

  it("los 56 equipos quedan repartidos, cada uno en una sola copa", () => {
    const all = cups.flatMap((c) => c.seeds);
    expect(all).toHaveLength(56);
    expect(new Set(all).size).toBe(56);
  });

  it("Oro = los 14 primeros + los 2 mejores segundos", () => {
    const oro = cups[0]!.seeds;
    expect(oro.filter((id) => id.endsWith("-r1"))).toHaveLength(14);
    expect(oro.filter((id) => id.endsWith("-r2"))).toEqual(["g00-r2", "g01-r2"]);
  });

  it("Plata = el resto de segundos (12) + los 4 mejores terceros", () => {
    const plata = cups[1]!.seeds;
    expect(plata.filter((id) => id.endsWith("-r2"))).toHaveLength(12);
    expect(plata.filter((id) => id.endsWith("-r3"))).toEqual(["g00-r3", "g01-r3", "g02-r3", "g03-r3"]);
  });

  it("Bronce = el resto de terceros (10) + los 6 mejores cuartos", () => {
    const bronce = cups[2]!.seeds;
    expect(bronce.filter((id) => id.endsWith("-r3"))).toHaveLength(10);
    expect(bronce.filter((id) => id.endsWith("-r4"))).toEqual([
      "g00-r4", "g01-r4", "g02-r4", "g03-r4", "g04-r4", "g05-r4",
    ]);
  });

  it("Madera = el resto de cuartos (8)", () => {
    expect(cups[3]!.seeds).toHaveLength(8);
    expect(cups[3]!.seeds.every((id) => id.endsWith("-r4"))).toBe(true);
  });

  it("sin promotionCounts (default) se comporta igual que antes — compatibilidad hacia atrás", () => {
    const classic = assignCups(records, ["ORO", "PLATA", "BRONCE", "MADERA"]);
    expect(classic.map((c) => c.seeds.length)).toEqual([14, 14, 14, 14]);
    expect(classic[0]!.seeds.every((id) => id.endsWith("-r1"))).toBe(true);
  });
});

describe("compareGroupStage — criterios", () => {
  it("prioriza puntos por partido", () => {
    const a = rec({ teamId: "a", rank: 1, points: 9, played: 3 });
    const b = rec({ teamId: "b", rank: 1, points: 6, played: 3 });
    expect(compareGroupStage(a, b)).toBeLessThan(0);
  });

  it("a igual PPG, decide diferencia de gol", () => {
    const a = rec({ teamId: "a", rank: 1, points: 6, goalDiff: 5 });
    const b = rec({ teamId: "b", rank: 1, points: 6, goalDiff: 2 });
    expect(compareGroupStage(a, b)).toBeLessThan(0);
  });

  it("a igual PPG y DG, decide fair play (menos deméritos)", () => {
    const a = rec({ teamId: "a", rank: 1, points: 6, goalDiff: 3, goalsFor: 4, fairPlayPoints: 1 });
    const b = rec({ teamId: "b", rank: 1, points: 6, goalDiff: 3, goalsFor: 4, fairPlayPoints: 7 });
    expect(compareGroupStage(a, b)).toBeLessThan(0);
  });
});
