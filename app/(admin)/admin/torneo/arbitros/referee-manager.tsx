"use client";

import { useActionState, useMemo, useState } from "react";
import { Button, Input, Select } from "@/components/ui";
import { addRefereeAction, removeRefereeAction, type ActionState } from "./actions";

interface RefereeRow {
  id: string;
  name: string;
  teamId: string | null;
  teamName: string | null;
}

const initialState: ActionState = {};

function normalize(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

export function RefereeManager({
  referees,
  teams,
}: {
  referees: RefereeRow[];
  teams: { id: string; name: string }[];
}) {
  const [state, formAction, pending] = useActionState<ActionState, FormData>(addRefereeAction, initialState);
  const [removing, setRemoving] = useState<string | null>(null);
  const [showList, setShowList] = useState(false);
  const [filter, setFilter] = useState("");

  const filtered = useMemo(() => {
    const q = normalize(filter.trim());
    if (!q) return referees;
    return referees.filter(
      (r) => normalize(r.name).includes(q) || (r.teamName && normalize(r.teamName).includes(q)),
    );
  }, [referees, filter]);

  return (
    <div className="flex flex-col gap-4">
      <form action={formAction} className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label htmlFor="ref-name" className="text-xs text-ink-faint">
            Nombre
          </label>
          <Input id="ref-name" name="name" required className="w-48" />
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor="ref-team" className="text-xs text-ink-faint">
            Equipo (si es jugador)
          </label>
          <Select id="ref-team" name="teamId" defaultValue="" className="w-56">
            <option value="">Sin equipo (externo)</option>
            {teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </Select>
        </div>
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Agregando…" : "Agregar árbitro"}
        </Button>
        {state.error && <span className="text-sm text-danger">{state.error}</span>}
      </form>

      {referees.length === 0 ? (
        <p className="text-sm text-ink-faint">Todavía no cargaste ningún árbitro.</p>
      ) : (
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => setShowList((v) => !v)}
            className="self-start text-sm font-semibold text-pop-soft hover:underline"
          >
            {showList ? "Ocultar" : "Ver"} lista completa ({referees.length})
          </button>

          {showList && (
            <div className="flex flex-col gap-2">
              <Input
                placeholder="Buscar árbitro o equipo…"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                className="h-9 max-w-xs text-sm"
              />
              <ul className="flex max-h-72 flex-wrap content-start gap-1.5 overflow-y-auto rounded-xl border border-line-soft bg-bg-deep/20 p-2">
                {filtered.map((r) => (
                  <li
                    key={r.id}
                    className="flex items-center gap-1.5 rounded-full border border-line-soft bg-surface-2 px-2 py-1 text-xs text-ink"
                  >
                    <span className="max-w-[12rem] truncate">{r.name}</span>
                    {r.teamName && <span className="font-mono text-[10px] text-ink-faint">({r.teamName})</span>}
                    <button
                      type="button"
                      disabled={removing === r.id}
                      onClick={async () => {
                        if (!confirm(`¿Sacar a ${r.name} de la lista de árbitros?`)) return;
                        setRemoving(r.id);
                        await removeRefereeAction(r.id);
                        setRemoving(null);
                      }}
                      className="text-danger hover:opacity-80 disabled:opacity-50"
                      aria-label={`Quitar a ${r.name}`}
                    >
                      ✕
                    </button>
                  </li>
                ))}
                {filtered.length === 0 && (
                  <li className="px-2 py-1 text-xs text-ink-faint">Sin resultados.</li>
                )}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
