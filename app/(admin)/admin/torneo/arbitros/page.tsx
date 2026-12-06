import Link from "next/link";
import { db } from "@/lib/db";
import { getActiveTournament } from "@/lib/tournament/queries";
import { listReferees, getFullSchedule } from "@/lib/services/referees";
import { formatHora } from "@/lib/datetime";
import { Card } from "@/components/ui";
import { RefereeManager } from "./referee-manager";
import { ScheduleGrid, type GridRow } from "./schedule-grid";

export const dynamic = "force-dynamic";
export const metadata = { title: "Árbitros", robots: { index: false } };

export default async function ArbitrosPage() {
  const tournament = await getActiveTournament();
  const [referees, schedule, teams] = await Promise.all([
    listReferees(tournament.id),
    getFullSchedule(tournament.id),
    db.team.findMany({
      where: { tournamentId: tournament.id, registrationStatus: { not: "CANCELLED" } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  // Columnas: una por cancha, en orden.
  const fieldOrders = [...new Set(schedule.map((m) => m.fieldOrder))].sort((a, b) => a - b);
  const fieldNames = new Map<number, string>();
  for (const m of schedule) fieldNames.set(m.fieldOrder, m.fieldName);

  // Filas: una por tanda (round), en orden — con los equipos que juegan en
  // esa tanda ya conocidos, para calcular los árbitros disponibles sin
  // volver a golpear la base por cada partido.
  const byRound = new Map<string, typeof schedule>();
  for (const m of schedule) {
    const arr = byRound.get(m.roundId) ?? [];
    arr.push(m);
    byRound.set(m.roundId, arr);
  }

  const rows: GridRow[] = [...byRound.entries()]
    .sort((a, b) => a[1][0]!.tanda - b[1][0]!.tanda)
    .map(([roundId, matches]) => {
      const busyTeams = new Set<string>();
      for (const m of matches) {
        if (m.homeTeamId) busyTeams.add(m.homeTeamId);
        if (m.awayTeamId) busyTeams.add(m.awayTeamId);
      }
      const availableReferees = referees
        .filter((r) => !r.teamId || !busyTeams.has(r.teamId))
        .map((r) => ({ id: r.id, name: r.name }));

      const cells: Record<number, GridRow["cells"][number]> = {};
      for (const m of matches) {
        cells[m.fieldOrder] = {
          slotId: m.slotId,
          competitionLabel: m.competitionLabel,
          homeTeamName: m.homeTeamName,
          awayTeamName: m.awayTeamName,
          refereeId: m.refereeId,
        };
      }

      return {
        roundId,
        tandaLabel: matches[0]!.tandaLabel,
        startsAtLabel: formatHora(matches[0]!.startsAt),
        cells: fieldOrders.map((order) => cells[order] ?? null),
        availableReferees,
      };
    });

  return (
    <div className="flex flex-col gap-6">
      <Link href="/admin/torneo" className="text-sm text-accent">
        ← Torneo
      </Link>
      <h1 className="font-display text-3xl font-semibold uppercase tracking-tight text-paper">
        Árbitros
      </h1>

      <Card>
        <h2 className="font-display text-lg font-semibold text-paper">Lista de árbitros</h2>
        <p className="mt-1 text-sm text-ink-soft">
          Si un árbitro es jugador de un equipo, ligalo a su equipo — el sistema no lo va a
          ofrecer para arbitrar en las tandas donde ese equipo juega. Los que no tienen equipo
          están disponibles siempre.
        </p>
        <div className="mt-4">
          <RefereeManager referees={referees} teams={teams} />
        </div>
      </Card>

      {schedule.length === 0 ? (
        <p className="text-ink-soft">Todavía no hay fixture generado.</p>
      ) : (
        <ScheduleGrid
          fieldLabels={fieldOrders.map((o) => fieldNames.get(o) ?? `Cancha ${o}`)}
          rows={rows}
        />
      )}
    </div>
  );
}
