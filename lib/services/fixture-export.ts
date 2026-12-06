import "server-only";
import { db } from "@/lib/db";
import { getFullSchedule } from "@/lib/services/referees";
import { formatHora } from "@/lib/datetime";

/**
 * Arma la grilla completa del fixture (grupos + copas) lista para exportar a
 * Excel, imitando el formato de planificación que ya usa la organización:
 * dos columnas de etiqueta (código de tanda + horario), una columna por
 * cancha, una fila por tanda y una fila intercalada por cada pausa de riego
 * (o el cambio de fase grupos→copas), con cada partido coloreado según su
 * grupo/copa para poder seguirlo de un vistazo a lo largo del día.
 */

export interface FixtureExportCell {
  fieldOrder: number;
  homeTeamName: string;
  awayTeamName: string;
  refereeName: string | null;
  /** Grupo o copa de este partido — mismo colorKey en toda la planilla. */
  colorKey: string;
}

export type FixtureExportRow =
  | { kind: "match"; code: string; timeLabel: string; cells: (FixtureExportCell | null)[] }
  | { kind: "break"; code: string; timeLabel: string };

export interface FixtureExportData {
  fieldLabels: string[];
  rows: FixtureExportRow[];
}

const CUP_ROUND_CODE: Record<string, string> = {
  OCTAVOS: "8vos",
  CUARTOS: "4tos",
  SEMIS: "Semis",
  FINAL: "Final",
};

export async function getFixtureExportData(tournamentId: string): Promise<FixtureExportData> {
  const [schedule, tournament] = await Promise.all([
    getFullSchedule(tournamentId),
    db.tournament.findUniqueOrThrow({ where: { id: tournamentId }, include: { config: true } }),
  ]);
  const config = tournament.config!;

  const fieldOrders = [...new Set(schedule.map((m) => m.fieldOrder))].sort((a, b) => a - b);
  const fieldNames = new Map<number, string>();
  for (const m of schedule) fieldNames.set(m.fieldOrder, m.fieldName);

  // Una entrada por tanda (round) — grupos y copas mezclados en orden
  // cronológico, porque en el día real una es la continuación de la otra.
  interface RoundEntry {
    startsAt: Date;
    phase: "GROUP" | "CUP";
    bracketRound: string | null;
    matches: typeof schedule;
  }
  const byRound = new Map<string, RoundEntry>();
  for (const m of schedule) {
    const entry =
      byRound.get(m.roundId) ??
      ({
        startsAt: m.startsAt,
        phase: m.groupName ? "GROUP" : "CUP",
        bracketRound: m.bracketRound,
        matches: [],
      } satisfies RoundEntry);
    entry.matches.push(m);
    byRound.set(m.roundId, entry);
  }

  const orderedRounds = [...byRound.values()].sort((a, b) => a.startsAt.getTime() - b.startsAt.getTime());

  const normalSlotMs = (config.matchDurationMin + config.turnoverMin) * 60_000;

  const rows: FixtureExportRow[] = [];
  let tandaCounter = 0;
  let breakCounter = 0;
  let prevRound: RoundEntry | null = null;

  for (const round of orderedRounds) {
    if (prevRound) {
      const gapMs = round.startsAt.getTime() - prevRound.startsAt.getTime() - normalSlotMs;
      if (gapMs > 60_000) {
        // Hubo una pausa (riego, o el cambio de fase de grupos a copas) —
        // se muestra en su propia fila, en el momento en que arranca (justo
        // después del recambio normal de la tanda anterior).
        const breakStart = new Date(prevRound.startsAt.getTime() + normalSlotMs);
        const isPhaseChange = prevRound.phase === "GROUP" && round.phase === "CUP";
        breakCounter++;
        rows.push({
          kind: "break",
          code: isPhaseChange ? "Pausa" : `R${breakCounter}`,
          timeLabel: formatHora(breakStart),
        });
      }
    }

    tandaCounter++;
    const code =
      round.phase === "GROUP"
        ? `T${tandaCounter}`
        : (CUP_ROUND_CODE[round.bracketRound ?? ""] ?? round.bracketRound ?? "Copas");

    const cellsByField = new Map<number, FixtureExportCell>();
    for (const m of round.matches) {
      cellsByField.set(m.fieldOrder, {
        fieldOrder: m.fieldOrder,
        homeTeamName: m.homeTeamName,
        awayTeamName: m.awayTeamName,
        refereeName: m.refereeName,
        colorKey: m.groupName ? `Grupo ${m.groupName}` : `Copa ${m.cupName}`,
      });
    }

    rows.push({
      kind: "match",
      code,
      timeLabel: formatHora(round.startsAt),
      cells: fieldOrders.map((order) => cellsByField.get(order) ?? null),
    });

    prevRound = round;
  }

  return {
    fieldLabels: fieldOrders.map((o) => fieldNames.get(o) ?? `Cancha ${o}`),
    rows,
  };
}
