"use client";

import { useActionState, useState, useTransition } from "react";
import type { FixtureMatchView } from "@/lib/tournament/groups-view";
import { Badge, Select } from "@/components/ui";
import { saveResult, assignRefereeAction, type ResultState } from "./actions";

export function ResultRow({
  match,
  availableReferees,
}: {
  match: FixtureMatchView;
  availableReferees: { id: string; name: string }[];
}) {
  const [state, action, pending] = useActionState<ResultState, FormData>(saveResult, {});
  const [mode, setMode] = useState<"score" | "walkover">(
    match.status === "WALKOVER" ? "walkover" : "score",
  );
  const [refereeId, setRefereeId] = useState(match.refereeId ?? "");
  const [refereePending, startRefereeTransition] = useTransition();
  const [refereeError, setRefereeError] = useState<string | null>(null);

  const refereeOptions =
    match.refereeId && !availableReferees.some((r) => r.id === match.refereeId)
      ? [{ id: match.refereeId, name: match.refereeName ?? "(árbitro en conflicto)" }, ...availableReferees]
      : availableReferees;

  const done = match.status === "FINISHED" || match.status === "WALKOVER";
  const savedOk = state.ok && state.matchId === match.id;

  return (
    <form action={action} className="contents">
      <input type="hidden" name="matchId" value={match.id} />
      <input type="hidden" name="mode" value={mode} />

      <div className="flex flex-col justify-center gap-0.5 border-b border-line-soft px-3 py-2.5 font-mono leading-tight">
        <span className="whitespace-nowrap text-sm font-semibold text-paper">{match.fieldName}</span>
        {match.groupName && <span className="text-[11px] text-ink-faint">Gr.{match.groupName}</span>}
      </div>

      <span className="min-w-0 truncate border-b border-line-soft px-3 py-2.5 text-right text-sm text-ink">
        {match.homeTeamName}
      </span>

      <div className="flex items-center justify-center gap-1.5 border-b border-line-soft px-2 py-2.5">
        {mode === "score" ? (
          <>
            <input
              name="homeScore"
              type="number"
              min={0}
              max={99}
              defaultValue={match.homeScore ?? ""}
              className="h-9 w-12 rounded-lg border border-line bg-surface-3 text-center text-sm"
              aria-label={`Goles ${match.homeTeamName}`}
            />
            <span className="text-ink-faint">-</span>
            <input
              name="awayScore"
              type="number"
              min={0}
              max={99}
              defaultValue={match.awayScore ?? ""}
              className="h-9 w-12 rounded-lg border border-line bg-surface-3 text-center text-sm"
              aria-label={`Goles ${match.awayTeamName}`}
            />
          </>
        ) : (
          <select
            name="walkover"
            defaultValue={match.walkoverTeamId ?? "NONE"}
            className="h-9 w-44 truncate rounded-lg border border-line bg-surface-3 px-2 text-xs"
          >
            <option value={match.homeTeamId ?? ""}>Se presentó {match.homeTeamName}</option>
            <option value={match.awayTeamId ?? ""}>Se presentó {match.awayTeamName}</option>
            <option value="NONE">Doble ausencia</option>
          </select>
        )}
      </div>

      <span className="min-w-0 truncate border-b border-line-soft px-3 py-2.5 text-sm text-ink">
        {match.awayTeamName}
      </span>

      <div className="flex items-center border-b border-line-soft px-3 py-2.5">
        {match.slotId && (
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <Select
              value={refereeId}
              disabled={refereePending}
              onChange={(e) => {
                const value = e.target.value;
                const slotId = match.slotId!;
                setRefereeId(value);
                setRefereeError(null);
                startRefereeTransition(async () => {
                  const res = await assignRefereeAction(slotId, value || null);
                  if (res.error) {
                    setRefereeError(res.error);
                    setRefereeId(match.refereeId ?? "");
                  }
                });
              }}
              className="h-9 w-full text-xs"
              aria-label="Árbitro"
            >
              <option value="">— Árbitro —</option>
              {refereeOptions.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
            {refereeError && <span className="truncate text-[11px] text-danger">{refereeError}</span>}
          </div>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-line-soft px-3 py-2.5">
        <button
          type="button"
          onClick={() => setMode((m) => (m === "score" ? "walkover" : "score"))}
          className="h-9 rounded-lg border border-line px-3 text-xs text-ink-faint hover:bg-surface-2"
        >
          {mode === "score" ? "Walkover" : "Goles"}
        </button>

        <button
          type="submit"
          disabled={pending}
          className="h-9 rounded-full bg-paper px-4 text-xs font-semibold text-bg-deep disabled:opacity-50"
        >
          {pending ? "…" : done ? "Actualizar" : "Guardar"}
        </button>

        {savedOk && <Badge tone="ok">guardado</Badge>}
        {done && !savedOk && <Badge tone="neutral">{match.status === "WALKOVER" ? "W.O." : "cargado"}</Badge>}
        {state.error && state.matchId === match.id && (
          <span className="text-xs text-danger">{state.error}</span>
        )}
      </div>
    </form>
  );
}
