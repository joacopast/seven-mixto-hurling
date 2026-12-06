import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { testDb, resetDb, seedTournament, seedConfirmedTeams } from "../helpers/db";
import { saveGroupAssignment, generateGroupPhaseFixture, setTournamentStatus } from "@/lib/services/groups";
import { createReferee, assignReferee } from "@/lib/services/referees";
import { getFixtureExportData } from "@/lib/services/fixture-export";

beforeEach(async () => {
  await resetDb();
});
afterAll(async () => {
  await testDb.$disconnect();
});

describe("getFixtureExportData", () => {
  it("arma códigos T1/T2/… por tanda, una fila de pausa (riego) donde corresponde, y colorea por grupo", async () => {
    const t = await seedTournament();
    await testDb.tournamentConfig.updateMany({
      where: { tournamentId: t.id },
      data: {
        groupCount: 2,
        groupSize: 4,
        fieldCount: 4,
        matchDurationMin: 15,
        turnoverMin: 5,
        waterBreakEveryMatches: 2,
        waterBreakMinutes: 10,
      },
    });
    const teams = await seedConfirmedTeams(t.id, 8);
    await setTournamentStatus(t.id, "REGISTRATION_CLOSED");
    await saveGroupAssignment(t.id, [teams.slice(0, 4).map((x) => x.id), teams.slice(4).map((x) => x.id)]);
    await generateGroupPhaseFixture(t.id);

    await createReferee(t.id, { name: "Externo" });
    const slot = await testDb.matchSlot.findFirstOrThrow({ where: { round: { tournamentId: t.id } } });
    const referee = await testDb.referee.findFirstOrThrow({ where: { tournamentId: t.id } });
    await assignReferee(slot.id, referee.id);

    const { fieldLabels, rows } = await getFixtureExportData(t.id);
    expect(fieldLabels).toEqual(["Cancha 1", "Cancha 2", "Cancha 3", "Cancha 4"]);

    const matchRows = rows.filter((r) => r.kind === "match");
    const breakRows = rows.filter((r) => r.kind === "break");

    // Con waterBreakEveryMatches=2, la pausa cae después de la 2da tanda.
    expect(matchRows.map((r) => r.code).slice(0, 3)).toEqual(["T1", "T2", "T3"]);
    expect(breakRows.length).toBeGreaterThan(0);
    expect(breakRows[0]!.code).toBe("R1");

    // La pausa queda ubicada entre la tanda 2 y la tanda 3.
    const idxT2 = rows.findIndex((r) => r.kind === "match" && r.code === "T2");
    const idxT3 = rows.findIndex((r) => r.kind === "match" && r.code === "T3");
    const idxBreak = rows.findIndex((r) => r.kind === "break");
    expect(idxBreak).toBeGreaterThan(idxT2);
    expect(idxBreak).toBeLessThan(idxT3);

    // Cada celda de grupo trae su colorKey ("Grupo A", "Grupo B", …) y el
    // partido con árbitro asignado lo muestra.
    const firstRow = matchRows[0]!;
    const assignedCell = firstRow.cells.find((c) => c?.refereeName === "Externo");
    expect(assignedCell).toBeTruthy();
    const groupCells = firstRow.cells.filter((c): c is NonNullable<typeof c> => c !== null);
    expect(groupCells.every((c) => c.colorKey.startsWith("Grupo "))).toBe(true);
  });
});
