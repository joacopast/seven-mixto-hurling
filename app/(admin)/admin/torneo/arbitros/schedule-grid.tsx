"use client";

import { useState, useTransition } from "react";
import { Select } from "@/components/ui";
import { assignRefereeAction } from "./actions";

export interface GridCell {
  slotId: string;
  competitionLabel: string;
  homeTeamName: string;
  awayTeamName: string;
  refereeId: string | null;
}

export interface GridRow {
  roundId: string;
  tandaLabel: string;
  startsAtLabel: string;
  cells: (GridCell | null)[];
  availableReferees: { id: string; name: string }[];
}

export function ScheduleGrid({ fieldLabels, rows }: { fieldLabels: string[]; rows: GridRow[] }) {
  return (
    <div className="overflow-x-auto rounded-card border border-line-soft">
      <table className="w-full min-w-[60rem] table-fixed text-sm">
        <thead className="bg-surface-2 text-left font-mono text-[11px] uppercase tracking-wide text-ink-faint">
          <tr>
            <th className="w-32 px-3 py-2">Tanda</th>
            {fieldLabels.map((label) => (
              <th key={label} className="px-3 py-2">
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-line-soft">
          {rows.map((row) => (
            <tr key={row.roundId} className="align-top">
              <td className="px-3 py-2">
                <div className="font-semibold text-ink">{row.tandaLabel}</div>
                <div className="font-mono text-xs text-pop-soft">{row.startsAtLabel}</div>
              </td>
              {row.cells.map((cell, i) =>
                cell ? (
                  <MatchCell key={cell.slotId} cell={cell} availableReferees={row.availableReferees} />
                ) : (
                  <td key={i} className="px-3 py-2 text-ink-faint">
                    —
                  </td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MatchCell({
  cell,
  availableReferees,
}: {
  cell: GridCell;
  availableReferees: { id: string; name: string }[];
}) {
  const [refereeId, setRefereeId] = useState(cell.refereeId ?? "");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Si ya tiene un árbitro asignado que ahora quedó en conflicto (ej. se
  // reprogramó la tanda), lo seguimos mostrando en la lista para no perderlo
  // de vista, aunque ya no se podría volver a elegir.
  const options =
    cell.refereeId && !availableReferees.some((r) => r.id === cell.refereeId)
      ? [{ id: cell.refereeId, name: "(árbitro en conflicto)" }, ...availableReferees]
      : availableReferees;

  return (
    <td className="px-3 py-2">
      <div className="flex flex-col gap-1">
        <span className="font-mono text-[10px] uppercase text-ink-faint">{cell.competitionLabel}</span>
        <span className="text-xs leading-snug text-ink">
          {cell.homeTeamName} <span className="text-ink-faint">vs</span> {cell.awayTeamName}
        </span>
        <Select
          value={refereeId}
          disabled={pending}
          onChange={(e) => {
            const value = e.target.value;
            setRefereeId(value);
            setError(null);
            startTransition(async () => {
              const res = await assignRefereeAction(cell.slotId, value || null);
              if (res.error) {
                setError(res.error);
                setRefereeId(cell.refereeId ?? "");
              }
            });
          }}
          className="h-8 text-xs"
        >
          <option value="">— Árbitro —</option>
          {options.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </Select>
        {error && <span className="text-[11px] text-danger">{error}</span>}
      </div>
    </td>
  );
}
