import "server-only";
import { db } from "@/lib/db";
import { writeAudit } from "@/lib/services/audit";
import { ROUND_LABEL, type BracketRoundName } from "@/lib/tournament/bracket";

export class RefereeError extends Error {
  constructor(
    message: string,
    public code: "NOT_FOUND" | "BAD_INPUT" | "CONFLICT",
  ) {
    super(message);
    this.name = "RefereeError";
  }
}

interface Ctx {
  userId?: string | null;
  ip?: string | null;
}

export interface RefereeView {
  id: string;
  name: string;
  teamId: string | null;
  teamName: string | null;
}

/** Todos los árbitros cargados para el torneo, con el nombre de su equipo (si tienen). */
export async function listReferees(tournamentId: string): Promise<RefereeView[]> {
  const referees = await db.referee.findMany({
    where: { tournamentId },
    include: { team: { select: { name: true } } },
    orderBy: { name: "asc" },
  });
  return referees.map((r) => ({
    id: r.id,
    name: r.name,
    teamId: r.teamId,
    teamName: r.team?.name ?? null,
  }));
}

export async function createReferee(
  tournamentId: string,
  input: { name: string; teamId?: string | null },
  ctx: Ctx = {},
): Promise<void> {
  const name = input.name.trim();
  if (!name) throw new RefereeError("El nombre no puede estar vacío.", "BAD_INPUT");

  if (input.teamId) {
    const team = await db.team.findFirst({ where: { id: input.teamId, tournamentId } });
    if (!team) throw new RefereeError("Ese equipo no es de este torneo.", "BAD_INPUT");
  }

  await db.$transaction(async (tx) => {
    const referee = await tx.referee.create({
      data: { tournamentId, name, teamId: input.teamId || null },
    });
    await writeAudit(tx, {
      tournamentId,
      userId: ctx.userId,
      action: "referee.create",
      entity: "Referee",
      entityId: referee.id,
      newValue: { name, teamId: input.teamId ?? null },
      ip: ctx.ip ?? null,
    });
  });
}

export async function deleteReferee(refereeId: string, ctx: Ctx = {}): Promise<void> {
  const referee = await db.referee.findUnique({ where: { id: refereeId } });
  if (!referee) throw new RefereeError("Árbitro no encontrado.", "NOT_FOUND");

  await db.$transaction(async (tx) => {
    // MatchSlot.refereeId es ON DELETE SET NULL — los partidos que tenía
    // asignados quedan sin árbitro, no se borran.
    await tx.referee.delete({ where: { id: refereeId } });
    await writeAudit(tx, {
      tournamentId: referee.tournamentId,
      userId: ctx.userId,
      action: "referee.delete",
      entity: "Referee",
      entityId: refereeId,
      previousValue: { name: referee.name, teamId: referee.teamId },
      ip: ctx.ip ?? null,
    });
  });
}

/** Los teamIds que ya tienen un partido agendado en esa tanda (round). */
async function teamsPlayingInRound(roundId: string): Promise<Set<string>> {
  const slots = await db.matchSlot.findMany({
    where: { roundId },
    include: { match: { select: { homeTeamId: true, awayTeamId: true } } },
  });
  const teams = new Set<string>();
  for (const s of slots) {
    if (s.match?.homeTeamId) teams.add(s.match.homeTeamId);
    if (s.match?.awayTeamId) teams.add(s.match.awayTeamId);
  }
  return teams;
}

/**
 * Árbitros que se pueden asignar a un partido de esa tanda: todos los que no
 * son jugadores de un equipo que también juega en esa misma tanda (los
 * árbitros sin equipo — externos — siempre están disponibles).
 */
export async function getAvailableReferees(tournamentId: string, roundId: string): Promise<RefereeView[]> {
  const [all, busyTeams] = await Promise.all([listReferees(tournamentId), teamsPlayingInRound(roundId)]);
  return all.filter((r) => !r.teamId || !busyTeams.has(r.teamId));
}

/**
 * Asigna (o quita, con `refereeId: null`) el árbitro de un partido. Vuelve a
 * validar el conflicto de tanda server-side — el `<select>` ya filtra, pero
 * nunca hay que confiar solo en lo que mandó el cliente.
 */
export async function assignReferee(
  slotId: string,
  refereeId: string | null,
  ctx: Ctx = {},
): Promise<void> {
  const slot = await db.matchSlot.findUnique({ where: { id: slotId }, include: { round: true } });
  if (!slot) throw new RefereeError("Partido no encontrado.", "NOT_FOUND");

  if (refereeId) {
    const referee = await db.referee.findUnique({ where: { id: refereeId } });
    if (!referee || referee.tournamentId !== slot.round.tournamentId) {
      throw new RefereeError("Árbitro no encontrado.", "NOT_FOUND");
    }
    if (referee.teamId) {
      const busyTeams = await teamsPlayingInRound(slot.roundId);
      if (busyTeams.has(referee.teamId)) {
        throw new RefereeError(
          `${referee.name} no puede arbitrar: su equipo juega en esa misma tanda.`,
          "CONFLICT",
        );
      }
    }
  }

  await db.$transaction(async (tx) => {
    await tx.matchSlot.update({ where: { id: slotId }, data: { refereeId } });
    await writeAudit(tx, {
      userId: ctx.userId,
      action: "referee.assign",
      entity: "MatchSlot",
      entityId: slotId,
      newValue: { refereeId },
      ip: ctx.ip ?? null,
    });
  });
}

export interface ScheduledMatchView {
  slotId: string;
  roundId: string;
  tanda: number;
  tandaLabel: string;
  startsAt: Date;
  fieldOrder: number;
  fieldName: string;
  competitionLabel: string;
  /** Nombre del grupo, solo en fase de grupos (ej. "A"). */
  groupName: string | null;
  /** Nombre de la copa, solo en fase de copas (ej. "ORO"). */
  cupName: string | null;
  /** Ronda de la llave en bruto, solo en fase de copas (ej. "OCTAVOS"). */
  bracketRound: string | null;
  homeTeamId: string | null;
  homeTeamName: string;
  awayTeamId: string | null;
  awayTeamName: string;
  status: string;
  refereeId: string | null;
  refereeName: string | null;
}

const BRACKET_ROUND_LABEL = ROUND_LABEL as Record<string, string>;

/** Todo el fixture del torneo (grupos + copas), con cancha, tanda y árbitro — para la grilla y el Excel. */
export async function getFullSchedule(tournamentId: string): Promise<ScheduledMatchView[]> {
  const slots = await db.matchSlot.findMany({
    where: { round: { tournamentId } },
    include: {
      round: true,
      field: true,
      referee: { select: { id: true, name: true } },
      match: {
        include: {
          homeTeam: { select: { id: true, name: true } },
          awayTeam: { select: { id: true, name: true } },
          group: { select: { name: true } },
          cup: { select: { name: true } },
          bracketMatch: { select: { round: true } },
        },
      },
    },
  });

  return slots
    .filter((s) => s.match)
    .map((s) => {
      const m = s.match!;
      const competitionLabel = m.group
        ? `Grupo ${m.group.name}`
        : m.cup
          ? `Copa ${m.cup.name}${m.bracketMatch ? ` · ${BRACKET_ROUND_LABEL[m.bracketMatch.round as BracketRoundName] ?? m.bracketMatch.round}` : ""}`
          : "—";
      return {
        slotId: s.id,
        roundId: s.roundId,
        tanda: s.round.order,
        tandaLabel: s.round.label,
        startsAt: s.round.startsAt,
        fieldOrder: s.field.order,
        fieldName: s.field.name,
        competitionLabel,
        groupName: m.group?.name ?? null,
        cupName: m.cup?.name ?? null,
        bracketRound: m.bracketMatch?.round ?? null,
        homeTeamId: m.homeTeamId,
        homeTeamName: m.homeTeam?.name ?? "—",
        awayTeamId: m.awayTeamId,
        awayTeamName: m.awayTeam?.name ?? "—",
        status: m.status,
        refereeId: s.referee?.id ?? null,
        refereeName: s.referee?.name ?? null,
      };
    })
    .sort((a, b) => a.tanda - b.tanda || a.fieldOrder - b.fieldOrder);
}
