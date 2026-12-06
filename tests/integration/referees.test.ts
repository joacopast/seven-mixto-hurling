import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { testDb, resetDb, seedTournament, seedConfirmedTeams } from "../helpers/db";
import { saveGroupAssignment, generateGroupPhaseFixture, setTournamentStatus } from "@/lib/services/groups";
import {
  listReferees,
  createReferee,
  deleteReferee,
  getAvailableReferees,
  assignReferee,
  getFullSchedule,
  RefereeError,
} from "@/lib/services/referees";

beforeEach(async () => {
  await resetDb();
});
afterAll(async () => {
  await testDb.$disconnect();
});

async function setupWithFixture() {
  const t = await seedTournament();
  await testDb.tournamentConfig.updateMany({
    where: { tournamentId: t.id },
    data: { groupCount: 2, groupSize: 4, fieldCount: 4 },
  });
  const teams = await seedConfirmedTeams(t.id, 8);
  await setTournamentStatus(t.id, "REGISTRATION_CLOSED");
  await saveGroupAssignment(t.id, [teams.slice(0, 4).map((x) => x.id), teams.slice(4).map((x) => x.id)]);
  await generateGroupPhaseFixture(t.id);
  return { t, teams };
}

describe("referees — alta, baja y listado", () => {
  it("crea árbitros con y sin equipo, y los lista con el nombre del equipo", async () => {
    const t = await seedTournament();
    const [team] = await seedConfirmedTeams(t.id, 1);
    await createReferee(t.id, { name: "Juan Pérez", teamId: team!.id });
    await createReferee(t.id, { name: "Externo Externín" });

    const referees = await listReferees(t.id);
    expect(referees).toHaveLength(2);
    const withTeam = referees.find((r) => r.name === "Juan Pérez");
    expect(withTeam?.teamName).toBe(team!.name);
    const external = referees.find((r) => r.name === "Externo Externín");
    expect(external?.teamId).toBeNull();
  });

  it("rechaza nombre vacío y un equipo que no existe en el torneo", async () => {
    const t = await seedTournament();
    await expect(createReferee(t.id, { name: "  " })).rejects.toBeInstanceOf(RefereeError);
    await expect(createReferee(t.id, { name: "X", teamId: "no-existe" })).rejects.toMatchObject({
      code: "BAD_INPUT",
    });
  });

  it("borra un árbitro sin romper nada", async () => {
    const t = await seedTournament();
    const [team] = await seedConfirmedTeams(t.id, 1);
    await createReferee(t.id, { name: "Juan", teamId: team!.id });
    const [ref] = await listReferees(t.id);
    await deleteReferee(ref!.id);
    expect(await listReferees(t.id)).toHaveLength(0);
  });
});

describe("referees — conflicto de tanda", () => {
  it("un árbitro externo (sin equipo) siempre está disponible", async () => {
    const { t } = await setupWithFixture();
    await createReferee(t.id, { name: "Externo" });
    const [round] = await testDb.round.findMany({ where: { tournamentId: t.id, phase: "GROUP" }, take: 1 });
    const available = await getAvailableReferees(t.id, round!.id);
    expect(available.map((r) => r.name)).toContain("Externo");
  });

  it("un árbitro cuyo equipo juega en esa tanda no está disponible, y asignarlo igual se rechaza", async () => {
    const { t, teams } = await setupWithFixture();
    await createReferee(t.id, { name: "Jugador-Árbitro", teamId: teams[0]!.id });
    const slot = await testDb.matchSlot.findFirstOrThrow({
      where: { round: { tournamentId: t.id, phase: "GROUP" } },
      include: { round: true },
    });

    const available = await getAvailableReferees(t.id, slot.roundId);
    expect(available.map((r) => r.name)).not.toContain("Jugador-Árbitro");

    const [ref] = await listReferees(t.id);
    await expect(assignReferee(slot.id, ref!.id)).rejects.toMatchObject({ code: "CONFLICT" });
  });

  it("asigna y desasigna un árbitro sin conflicto correctamente", async () => {
    const { t } = await setupWithFixture();
    await createReferee(t.id, { name: "Externo" });
    const [ref] = await listReferees(t.id);
    const slot = await testDb.matchSlot.findFirstOrThrow({
      where: { round: { tournamentId: t.id, phase: "GROUP" } },
    });

    await assignReferee(slot.id, ref!.id);
    let fresh = await testDb.matchSlot.findUniqueOrThrow({ where: { id: slot.id } });
    expect(fresh.refereeId).toBe(ref!.id);

    await assignReferee(slot.id, null);
    fresh = await testDb.matchSlot.findUniqueOrThrow({ where: { id: slot.id } });
    expect(fresh.refereeId).toBeNull();
  });
});

describe("getFullSchedule", () => {
  it("devuelve todos los partidos de grupo con su cancha, tanda y etiqueta de competencia", async () => {
    const { t } = await setupWithFixture();
    const schedule = await getFullSchedule(t.id);
    expect(schedule).toHaveLength(12); // 2 grupos × 6 partidos
    expect(schedule.every((m) => m.competitionLabel.startsWith("Grupo "))).toBe(true);
    // Ordenado por tanda y después por cancha.
    for (let i = 1; i < schedule.length; i++) {
      const a = schedule[i - 1]!;
      const b = schedule[i]!;
      expect(a.tanda < b.tanda || (a.tanda === b.tanda && a.fieldOrder <= b.fieldOrder)).toBe(true);
    }
  });
});
