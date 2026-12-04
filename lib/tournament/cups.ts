/**
 * Asignación de copas y siembra — función pura. Ver docs/arquitectura.html §2, §3, §11.
 *
 * Estrategia GROUP_POSITION (default): el 1º de cada grupo va a la copa de mayor
 * jerarquía (Oro), el 2º a la siguiente (Plata), etc. Dentro de cada copa los 16
 * equipos se siembran 1..16 según su rendimiento en la fase de grupos.
 *
 * Estrategia GROUP_POSITION_WITH_PROMOTION (`promotionCounts` no vacío): para
 * cuando la cantidad de grupos no es potencia de 2 (ej. 14 grupos de 4 = 56
 * equipos). Cada copa se arma con el resto de su posición propia más los N
 * mejores de la posición siguiente, en cascada, hasta que cada copa da un
 * tamaño que sí es potencia de 2 — sin esto hay que recurrir a byes, que el
 * motor de llaves (`bracket.ts`) no soporta.
 */

export interface GroupStageRecord {
  teamId: string;
  /** Posición final en el grupo (1..N). */
  rank: number;
  played: number;
  points: number;
  goalDiff: number;
  goalsFor: number;
  fairPlayPoints: number;
}

export interface CupAssignment {
  cupName: string;
  /** 1 = copa más alta (Oro). */
  tier: number;
  /** teamIds ordenados por siembra: seeds[0] es el seed 1. */
  seeds: string[];
}

/** Comparador de rendimiento en fase de grupos (mejor primero). */
export function compareGroupStage(a: GroupStageRecord, b: GroupStageRecord): number {
  const ppgA = a.played > 0 ? a.points / a.played : 0;
  const ppgB = b.played > 0 ? b.points / b.played : 0;
  if (ppgA !== ppgB) return ppgB - ppgA;
  if (a.goalDiff !== b.goalDiff) return b.goalDiff - a.goalDiff;
  if (a.goalsFor !== b.goalsFor) return b.goalsFor - a.goalsFor;
  if (a.fairPlayPoints !== b.fairPlayPoints) return a.fairPlayPoints - b.fairPlayPoints;
  return a.teamId.localeCompare(b.teamId);
}

/**
 * @param records  todos los GroupTeam del torneo, con rank calculado
 * @param cupNames  nombres de las copas de mayor a menor (["ORO","PLATA","BRONCE","MADERA"])
 * @param promotionCounts  solo para GROUP_POSITION_WITH_PROMOTION: `promotionCounts[i]`
 *   equipos de la posición i+2 (ej. i=0 → 2dos) que suben a la copa i (ej. Oro).
 *   Vacío (default) = comportamiento clásico, un puesto por copa.
 */
export function assignCups(
  records: GroupStageRecord[],
  cupNames: string[],
  promotionCounts: number[] = [],
): CupAssignment[] {
  // Pool de equipos por posición de grupo (1º, 2º, 3º…), ordenado de mejor a
  // peor con el mismo criterio de desempate que las posiciones dentro de un
  // grupo — hace falta para elegir "los N mejores" de una posición al
  // promocionar equipos entre copas. `.splice()` sobre estos arrays (abajo)
  // es intencional: así la copa siguiente ve automáticamente lo que quedó
  // disponible después de que la anterior se llevó los suyos.
  const maxRank = records.reduce((m, r) => Math.max(m, r.rank), 0);
  const pools = new Map<number, string[]>();
  for (let rank = 1; rank <= maxRank; rank++) {
    pools.set(
      rank,
      records
        .filter((r) => r.rank === rank)
        .sort(compareGroupStage)
        .map((r) => r.teamId),
    );
  }

  return cupNames.map((cupName, index) => {
    const tierRank = index + 1;
    const ownPool = pools.get(tierRank) ?? [];
    const promote = promotionCounts[index] ?? 0;
    const promoted = promote > 0 ? (pools.get(tierRank + 1) ?? []).splice(0, promote) : [];
    return { cupName, tier: tierRank, seeds: [...ownPool, ...promoted] };
  });
}
