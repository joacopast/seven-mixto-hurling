import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { testDb, resetDb, seedTournament, seedConfirmedTeams } from "../helpers/db";
import {
  adminCreateTeam,
  adminUpdateTeam,
  adminAddPlayer,
  adminRemovePlayer,
  adminDeleteTeam,
  updatePlayer,
  AdminTeamError,
} from "@/lib/services/admin-teams";
import { updateTournamentConfig, ConfigError } from "@/lib/services/config";
import { saveGroupAssignment, generateGroupPhaseFixture, setTournamentStatus } from "@/lib/services/groups";
import { setGroupMatchResult } from "@/lib/services/results";
import { promoteWaitlistEntry, autoPromoteWaitlist } from "@/lib/services/waitlist";
import { joinWaitlist } from "@/lib/services/waitlist";
import type { ConfigFormInput } from "@/lib/validation/config";

beforeEach(async () => {
  await resetDb();
});
afterAll(async () => {
  await testDb.$disconnect();
});

/* ---------------- Admin teams ---------------- */

describe("admin-teams", () => {
  it("crea un equipo confirmado con su usuario responsable", async () => {
    const t = await seedTournament();
    const team = await adminCreateTeam({
      tournamentId: t.id,
      name: "Alemania",
      contactName: "Org",
      contactEmail: "invitados@test.local",
      contactPhone: "1",
      registrationStatus: "CONFIRMED",
    });
    const fresh = await testDb.team.findUniqueOrThrow({
      where: { id: team.id },
      include: { registration: true, manager: true },
    });
    expect(fresh.registrationStatus).toBe("CONFIRMED");
    expect(fresh.paymentStatus).toBe("APPROVED");
    expect(fresh.registration!.status).toBe("CONFIRMED");
    expect(fresh.manager.role).toBe("TEAM_MANAGER");

    const audit = await testDb.auditLog.findFirst({ where: { action: "team.admin.create" } });
    expect(audit).not.toBeNull();

    const statusNotif = await testDb.notification.findFirst({
      where: { type: "STATUS_CHANGED", recipientTeamId: team.id },
    });
    expect(statusNotif).not.toBeNull();
    expect(statusNotif!.recipientUserId).toBe(fresh.managerUserId);
  });

  it("edita datos del equipo y audita el diff", async () => {
    const t = await seedTournament();
    const [team] = await seedConfirmedTeams(t.id, 1);
    await adminUpdateTeam(team!.id, { name: "Francia", seed: 5 });
    const fresh = await testDb.team.findUniqueOrThrow({ where: { id: team!.id } });
    expect(fresh.name).toBe("Francia");
    expect(fresh.shortName).toBe("FRA");
    expect(fresh.seed).toBe(5);
    const audit = await testDb.auditLog.findFirstOrThrow({ where: { action: "team.admin.update" } });
    expect(audit.previousValue).toMatchObject({ name: "Equipo team01" });

    const adminAlert = await testDb.notification.findFirst({
      where: { type: "ADMIN_ALERT", dedupeKey: { startsWith: "admin-alert:team.admin.update:" } },
    });
    expect(adminAlert).not.toBeNull();
  });

  it("rechaza crear o editar un equipo con un país ya inscripto (torneo formato mundial)", async () => {
    const t = await seedTournament();
    await adminCreateTeam({
      tournamentId: t.id,
      name: "España",
      contactName: "Org",
      contactEmail: "esp@test.local",
      contactPhone: "1",
      registrationStatus: "CONFIRMED",
    });

    await expect(
      adminCreateTeam({
        tournamentId: t.id,
        name: "España",
        contactName: "Org 2",
        contactEmail: "esp2@test.local",
        contactPhone: "2",
        registrationStatus: "CONFIRMED",
      }),
    ).rejects.toMatchObject({ code: "DUP_COUNTRY" });

    const [otro] = await seedConfirmedTeams(t.id, 1, { prefix: "otro" });
    await expect(adminUpdateTeam(otro!.id, { name: "España" })).rejects.toMatchObject({
      code: "DUP_COUNTRY",
    });
  });

  it("agrega y quita jugadores; rechaza documento duplicado", async () => {
    const t = await seedTournament();
    const [team] = await seedConfirmedTeams(t.id, 1);
    await adminAddPlayer(team!.id, {
      firstName: "Ana", lastName: "G", docType: "DNI", docNumber: "30.111.222", birthDate: "1995-01-01", gender: "F",
    });
    await expect(
      adminAddPlayer(team!.id, {
        firstName: "Otra", lastName: "P", docType: "DNI", docNumber: "30111222", birthDate: "1995-01-01", gender: "F",
      }),
    ).rejects.toMatchObject({ code: "DUP_DOC" });

    const players = await testDb.player.findMany({ where: { teamId: team!.id } });
    expect(players).toHaveLength(1);
    await adminRemovePlayer(players[0]!.id);
    expect(await testDb.player.count({ where: { teamId: team!.id } })).toBe(0);
  });

  it("agregar un jugador extra (>10) recalcula lo que debe el equipo y, si ya estaba todo pagado, lo pasa a seña pagada", async () => {
    const t = await seedTournament(); // basePlayers 10, earlyPrice 275.000, extraPlayerPrice 27.500
    const [team] = await seedConfirmedTeams(t.id, 1, { playersPerTeam: 10 });
    const totalAmount = 275_000_00;
    await testDb.registration.update({
      where: { teamId: team!.id },
      data: { totalAmount, baseAmount: totalAmount, playerCountQuoted: 10, priceTier: "EARLY", quotedAt: new Date() },
    });
    const registration = await testDb.registration.findUniqueOrThrow({ where: { teamId: team!.id } });
    await testDb.payment.create({
      data: {
        registrationId: registration.id,
        provider: "MANUAL_TRANSFER",
        status: "APPROVED",
        amount: totalAmount,
        currency: "ARS",
        approvedAt: new Date(),
      },
    });

    await adminAddPlayer(team!.id, {
      firstName: "Extra", lastName: "P", docType: "DNI", docNumber: "11.111.111", birthDate: "1995-01-01", gender: "F",
    });

    const fresh = await testDb.registration.findUniqueOrThrow({ where: { teamId: team!.id } });
    expect(fresh.playerCountQuoted).toBe(11);
    expect(fresh.priceTier).toBe("EARLY"); // la tarifa queda congelada, no se recalcula por fecha
    expect(fresh.totalAmount).toBe(totalAmount + 27_500_00);
    expect(fresh.status).toBe("DEPOSIT_PAID"); // ya no le alcanza lo pagado con el nuevo total

    const freshTeam = await testDb.team.findUniqueOrThrow({ where: { id: team!.id } });
    expect(freshTeam.registrationStatus).toBe("DEPOSIT_PAID");

    const requoteAudit = await testDb.auditLog.findFirst({ where: { action: "registration.requote" } });
    expect(requoteAudit).not.toBeNull();
    const statusAudit = await testDb.auditLog.findFirst({ where: { action: "registration.requote.status" } });
    expect(statusAudit).not.toBeNull();
  });

  it("sacar al jugador extra de nuevo vuelve a confirmar el equipo si lo pagado ya alcanza", async () => {
    const t = await seedTournament();
    const [team] = await seedConfirmedTeams(t.id, 1, { playersPerTeam: 10 });
    const totalAmount = 275_000_00;
    await testDb.registration.update({
      where: { teamId: team!.id },
      data: { totalAmount, baseAmount: totalAmount, playerCountQuoted: 10, priceTier: "EARLY", quotedAt: new Date() },
    });
    const registration = await testDb.registration.findUniqueOrThrow({ where: { teamId: team!.id } });
    await testDb.payment.create({
      data: {
        registrationId: registration.id,
        provider: "MANUAL_TRANSFER",
        status: "APPROVED",
        amount: totalAmount,
        currency: "ARS",
        approvedAt: new Date(),
      },
    });
    await adminAddPlayer(team!.id, {
      firstName: "Extra", lastName: "P", docType: "DNI", docNumber: "11.111.111", birthDate: "1995-01-01", gender: "F",
    });
    expect((await testDb.registration.findUniqueOrThrow({ where: { teamId: team!.id } })).status).toBe(
      "DEPOSIT_PAID",
    );

    const extra = await testDb.player.findFirstOrThrow({ where: { teamId: team!.id, docNumber: "11111111" } });
    await adminRemovePlayer(extra.id);

    const fresh = await testDb.registration.findUniqueOrThrow({ where: { teamId: team!.id } });
    expect(fresh.playerCountQuoted).toBe(10);
    expect(fresh.totalAmount).toBe(totalAmount);
    expect(fresh.status).toBe("CONFIRMED");
    const freshTeam = await testDb.team.findUniqueOrThrow({ where: { id: team!.id } });
    expect(freshTeam.registrationStatus).toBe("CONFIRMED");
  });

  it("un equipo cargado a mano como CONFIRMED sin ningún pago no baja de estado al agregarle jugadores, aunque se cotice de verdad", async () => {
    const t = await seedTournament();
    const team = await adminCreateTeam({
      tournamentId: t.id,
      name: "Bélgica",
      contactName: "Org",
      contactEmail: "bel@test.local",
      contactPhone: "1",
      registrationStatus: "CONFIRMED",
    });

    await adminAddPlayer(team.id, {
      firstName: "A", lastName: "B", docType: "DNI", docNumber: "1", birthDate: "1995-01-01", gender: "F",
    });

    const freshTeam = await testDb.team.findUniqueOrThrow({ where: { id: team.id } });
    expect(freshTeam.registrationStatus).toBe("CONFIRMED"); // no lo baja: no hay plata aprobada que reconciliar
    const reg = await testDb.registration.findUniqueOrThrow({ where: { teamId: team.id } });
    expect(reg.totalAmount).toBeGreaterThan(0); // pero sí queda cotizado de verdad, no en 0
    expect(reg.playerCountQuoted).toBe(1);
  });

  it("editar un jugador (no agregar/sacar) no toca el precio de la inscripción", async () => {
    const t = await seedTournament();
    const [team] = await seedConfirmedTeams(t.id, 1, { playersPerTeam: 10 });
    await testDb.registration.update({
      where: { teamId: team!.id },
      data: { totalAmount: 275_000_00, playerCountQuoted: 10, priceTier: "EARLY", quotedAt: new Date() },
    });
    const player = await testDb.player.findFirstOrThrow({ where: { teamId: team!.id } });

    await updatePlayer(player.id, {
      firstName: "Corregido",
      lastName: player.lastName,
      docType: "DNI",
      docNumber: player.docNumber,
      birthDate: "1995-01-01",
      gender: "F",
    });

    const fresh = await testDb.registration.findUniqueOrThrow({ where: { teamId: team!.id } });
    expect(fresh.totalAmount).toBe(275_000_00);
    expect(fresh.playerCountQuoted).toBe(10);
    const freshPlayer = await testDb.player.findUniqueOrThrow({ where: { id: player.id } });
    expect(freshPlayer.firstName).toBe("Corregido");
    const audit = await testDb.auditLog.findFirst({ where: { action: "player.update" } });
    expect(audit).not.toBeNull();
  });

  it("no permite eliminar un equipo con partidos; sí uno sin partidos", async () => {
    const t = await seedTournament();
    const [a, b] = await seedConfirmedTeams(t.id, 2);
    await testDb.match.create({
      data: { tournamentId: t.id, phase: "GROUP", homeTeamId: a!.id, awayTeamId: b!.id, status: "SCHEDULED" },
    });
    await expect(adminDeleteTeam(a!.id)).rejects.toMatchObject({ code: "HAS_MATCHES" });

    const [c] = await seedConfirmedTeams(t.id, 1, { prefix: "solo" });
    await adminDeleteTeam(c!.id);
    expect(await testDb.team.count({ where: { id: c!.id } })).toBe(0);
  });
});

/* ---------------- Config ---------------- */

function configInput(over: Partial<ConfigFormInput> = {}): ConfigFormInput {
  return {
    name: "Seven Mixto 2026",
    edition: "2026",
    venueName: "",
    startDate: null,
    endDate: null,
    maxTeams: 64,
    groupCount: 16,
    groupSize: 4,
    cupNames: "ORO, PLATA, BRONCE, MADERA",
    cupAssignmentStrategy: "GROUP_POSITION",
    thirdPlaceMatch: false,
    matchDurationMin: 15,
    fieldCount: 6,
    turnoverMin: 5,
    drawResolution: "SHOOTOUT",
    waterBreakEveryMatches: 4,
    waterBreakMinutes: 7,
    pointsWin: 3,
    pointsDraw: 1,
    pointsLoss: 0,
    pointsWalkover: 3,
    walkoverScore: "3-0",
    tiebreakers: ["POINTS", "GOAL_DIFF", "GOALS_FOR", "DRAW_LOTS"],
    minPlayers: 7,
    maxPlayers: 20,
    playersOnField: 7,
    maxMenOnField: 3,
    minPlayerAge: 16,
    basePlayers: 10,
    earlyPrice: 275_000_00,
    latePrice: 300_000_00,
    extraPlayerPrice: 27_500_00,
    priceChangeAt: new Date("2026-11-15T00:00:00-03:00"),
    paymentSurchargePct: 6,
    paymentMethod: "MANUAL_TRANSFER",
    bankAlias: "seven.mixto",
    bankCbu: "0000000000000000000000",
    whatsappPhone: "5491100000000",
    registrationOpensAt: null,
    registrationClosesAt: null,
    rosterLockAt: null,
    teamEditLockAt: null,
    waitlistPaymentWindowHours: 48,
    rulesMarkdown: "Reglas nuevas",
    inclusionsList: "Pancho\nFruta",
    faqJson: '[{"q":"a","a":"b"}]',
    instagramUrl: "https://instagram.com/sevenmixtohurling",
    ...over,
  };
}

describe("updateTournamentConfig", () => {
  it("guarda precios (pesos→centavos), recargo (%→bp), tiebreakers y contenido", async () => {
    const t = await seedTournament();
    await updateTournamentConfig(t.id, configInput({ earlyPrice: 280_000_00, paymentSurchargePct: 5.5 }));
    const c = await testDb.tournamentConfig.findUniqueOrThrow({ where: { tournamentId: t.id } });
    expect(c.earlyPrice).toBe(280_000_00);
    expect(c.paymentSurchargeBp).toBe(550);
    expect(c.tiebreakers).toEqual(["POINTS", "GOAL_DIFF", "GOALS_FOR", "DRAW_LOTS"]);
    expect(c.inclusionsList).toEqual(["Pancho", "Fruta"]);
    expect(c.rulesMarkdown).toBe("Reglas nuevas");
  });

  it("devuelve warnings cuando la estructura no cierra", async () => {
    const t = await seedTournament();
    const { warnings } = await updateTournamentConfig(t.id, configInput({ groupCount: 4, groupSize: 4, maxTeams: 64 }));
    expect(warnings.some((w) => w.includes("entran"))).toBe(true);
  });

  it("bloquea cambiar equipos/grupos si ya hay grupos creados", async () => {
    const t = await seedTournament();
    await testDb.group.create({ data: { tournamentId: t.id, name: "A", order: 1 } });
    await expect(
      updateTournamentConfig(t.id, configInput({ groupCount: 8 })),
    ).rejects.toMatchObject({ code: "LOCKED" });
  });

  it("regenera el fixture de grupos solo si cambia algo de partidos/canchas y no hay resultados", async () => {
    const t = await seedTournament();
    await testDb.tournamentConfig.updateMany({
      where: { tournamentId: t.id },
      data: { groupCount: 2, groupSize: 4, fieldCount: 4, turnoverMin: 5 },
    });
    const teams = await seedConfirmedTeams(t.id, 8);
    await setTournamentStatus(t.id, "REGISTRATION_CLOSED");
    await saveGroupAssignment(t.id, [teams.slice(0, 4).map((x) => x.id), teams.slice(4).map((x) => x.id)]);
    await generateGroupPhaseFixture(t.id);
    const before = await testDb.round.findMany({ where: { tournamentId: t.id, phase: "GROUP" }, orderBy: { order: "asc" } });
    expect(before[1]!.startsAt.getTime() - before[0]!.startsAt.getTime()).toBe(20 * 60_000); // 15+5

    const { notices } = await updateTournamentConfig(
      t.id,
      configInput({ groupCount: 2, groupSize: 4, fieldCount: 4, turnoverMin: 10 }),
    );

    expect(notices.some((n) => n.includes("Fixture de grupos regenerado"))).toBe(true);
    const after = await testDb.round.findMany({ where: { tournamentId: t.id, phase: "GROUP" }, orderBy: { order: "asc" } });
    expect(after[1]!.startsAt.getTime() - after[0]!.startsAt.getTime()).toBe(25 * 60_000); // 15+10 nuevo
  });

  it("si ya hay resultados de grupo, no toca el fixture y avisa por qué", async () => {
    const t = await seedTournament();
    await testDb.tournamentConfig.updateMany({
      where: { tournamentId: t.id },
      data: { groupCount: 2, groupSize: 4, fieldCount: 4, turnoverMin: 5 },
    });
    const teams = await seedConfirmedTeams(t.id, 8);
    await setTournamentStatus(t.id, "REGISTRATION_CLOSED");
    await saveGroupAssignment(t.id, [teams.slice(0, 4).map((x) => x.id), teams.slice(4).map((x) => x.id)]);
    await generateGroupPhaseFixture(t.id);
    await setTournamentStatus(t.id, "GROUPS_PUBLISHED");
    const anyMatch = await testDb.match.findFirst({ where: { tournamentId: t.id, phase: "GROUP" } });
    await setGroupMatchResult(anyMatch!.id, { homeScore: 1, awayScore: 0 });

    const before = await testDb.round.findMany({ where: { tournamentId: t.id, phase: "GROUP" }, orderBy: { order: "asc" } });

    const { warnings, notices } = await updateTournamentConfig(
      t.id,
      configInput({ groupCount: 2, groupSize: 4, fieldCount: 4, turnoverMin: 10 }),
    );

    expect(warnings.some((w) => w.includes("no se aplicaron al"))).toBe(true);
    expect(notices.some((n) => n.includes("Fixture"))).toBe(false);
    const after = await testDb.round.findMany({ where: { tournamentId: t.id, phase: "GROUP" }, orderBy: { order: "asc" } });
    expect(after.map((r) => r.startsAt.getTime())).toEqual(before.map((r) => r.startsAt.getTime()));
  });
});

/* ---------------- Waitlist ---------------- */

describe("lista de espera", () => {
  async function fullTournamentWithWaitlist() {
    const t = await seedTournament({ maxTeams: 2 });
    await seedConfirmedTeams(t.id, 2);
    // 2 en lista de espera
    await joinWaitlist({ teamName: "Portugal", contactName: "A", contactEmail: "e1@test.local", contactPhone: "1" });
    await joinWaitlist({ teamName: "Países Bajos", contactName: "B", contactEmail: "e2@test.local", contactPhone: "2" });
    return t;
  }

  it("joinWaitlist rechaza un país ya inscripto", async () => {
    const t = await seedTournament();
    await seedConfirmedTeams(t.id, 1); // ocupa el torneo con un equipo (no un país real, va directo a DB)
    await joinWaitlist({ teamName: "Japón", contactName: "A", contactEmail: "e1@test.local", contactPhone: "1" });

    await expect(
      joinWaitlist({ teamName: "Japón", contactName: "B", contactEmail: "e2@test.local", contactPhone: "2" }),
    ).rejects.toMatchObject({ code: "DUPLICATE_TEAM" });

    const adminAlert = await testDb.notification.findFirst({
      where: { type: "ADMIN_ALERT", dedupeKey: { startsWith: "admin-alert:waitlist.join:" } },
    });
    expect(adminAlert).not.toBeNull();
  });

  it("joinWaitlist avisa por mail al responsable que quedó en lista de espera", async () => {
    const t = await seedTournament();
    await joinWaitlist({ teamName: "Japón", contactName: "A", contactEmail: "e1@test.local", contactPhone: "1" });

    const notif = await testDb.notification.findFirst({
      where: { type: "STATUS_CHANGED", dedupeKey: { startsWith: "waitlist-joined:" } },
    });
    expect(notif).not.toBeNull();
    expect((notif!.payload as { kind?: string }).kind).toBe("waitlist_joined");
  });

  it("promoteWaitlistEntry rechaza si no hay cupos", async () => {
    const t = await fullTournamentWithWaitlist();
    const wl = await testDb.registration.findFirstOrThrow({ where: { tournamentId: t.id, status: "WAITLISTED" } });
    await expect(promoteWaitlistEntry(wl.id)).rejects.toThrow(/cupos/i);
  });

  it("autoPromoteWaitlist llena los cupos que se liberan", async () => {
    const t = await fullTournamentWithWaitlist();
    // Se cancela un equipo confirmado → 1 cupo libre.
    const confirmed = await testDb.team.findFirstOrThrow({ where: { tournamentId: t.id, registrationStatus: "CONFIRMED" } });
    await testDb.team.update({ where: { id: confirmed.id }, data: { registrationStatus: "CANCELLED" } });
    await testDb.registration.updateMany({ where: { teamId: confirmed.id }, data: { status: "CANCELLED" } });

    const res = await autoPromoteWaitlist(t.id);
    expect(res.promoted).toBe(1);

    const invited = await testDb.registration.findFirst({
      where: { tournamentId: t.id, status: "PENDING_PAYMENT", waitlistInvitedAt: { not: null } },
    });
    expect(invited).not.toBeNull();
    expect(invited!.waitlistExpiresAt).not.toBeNull();

    const notif = await testDb.notification.findFirst({ where: { type: "WAITLIST_INVITED" } });
    expect(notif).not.toBeNull();
  });

  it("expira invitaciones vencidas sin pago y promueve al siguiente", async () => {
    const t = await fullTournamentWithWaitlist();
    const confirmed = await testDb.team.findFirstOrThrow({ where: { tournamentId: t.id, registrationStatus: "CONFIRMED" } });
    await testDb.team.update({ where: { id: confirmed.id }, data: { registrationStatus: "CANCELLED" } });
    await testDb.registration.updateMany({ where: { teamId: confirmed.id }, data: { status: "CANCELLED" } });

    await autoPromoteWaitlist(t.id); // promueve al primero
    // Forzar vencimiento.
    await testDb.registration.updateMany({
      where: { tournamentId: t.id, waitlistInvitedAt: { not: null } },
      data: { waitlistExpiresAt: new Date(Date.now() - 3_600_000) },
    });

    const res = await autoPromoteWaitlist(t.id);
    expect(res.expired).toBe(1);
    expect(res.promoted).toBe(1);

    // El primero volvió a WAITLISTED, el segundo quedó invitado.
    const waiting = await testDb.registration.count({ where: { tournamentId: t.id, status: "WAITLISTED" } });
    expect(waiting).toBe(1);

    const expiredNotif = await testDb.notification.findFirst({
      where: { type: "STATUS_CHANGED", dedupeKey: { startsWith: "waitlist-expired:" } },
    });
    expect(expiredNotif).not.toBeNull();
    expect((expiredNotif!.payload as { kind?: string }).kind).toBe("waitlist_expired");
  });
});
