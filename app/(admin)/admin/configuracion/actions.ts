"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requireRole } from "@/lib/auth/guards";
import { getActiveTournament } from "@/lib/tournament/queries";
import { configFormSchema } from "@/lib/validation/config";
import { updateTournamentConfig, ConfigError } from "@/lib/services/config";
import { clearGroupsAndFixture, GroupsError } from "@/lib/services/groups";
import { resetTournament } from "@/lib/services/reset";

export interface ConfigState {
  ok?: boolean;
  error?: string;
  warnings?: string[];
  notices?: string[];
  fieldErrors?: Record<string, string>;
}

export async function saveConfig(_prev: ConfigState, formData: FormData): Promise<ConfigState> {
  const admin = await requireRole("ADMIN");
  const hdrs = await headers();
  const ip = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  const raw = {
    ...Object.fromEntries(formData.entries()),
    thirdPlaceMatch: formData.get("thirdPlaceMatch") === "on",
    tiebreakers: formData.getAll("tiebreakers"),
  };

  const parsed = configFormSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const i of parsed.error.issues) fieldErrors[i.path.join(".")] = i.message;
    return { error: "Revisá los campos marcados.", fieldErrors };
  }

  try {
    const t = await getActiveTournament();
    const { warnings, notices } = await updateTournamentConfig(t.id, parsed.data, { userId: admin.id, ip });
    revalidatePath("/admin/configuracion");
    revalidatePath("/admin");
    revalidatePath("/admin/torneo");
    revalidatePath("/admin/torneo/grupos");
    revalidatePath("/admin/torneo/resultados");
    revalidatePath("/admin/torneo/copas");
    revalidatePath("/mi-equipo");
    revalidatePath("/");
    revalidatePath("/torneo");
    revalidatePath("/reglamento");
    return { ok: true, warnings, notices };
  } catch (err) {
    if (err instanceof ConfigError) return { error: err.message };
    console.error("saveConfig", err);
    return { error: "No se pudo guardar. Probá de nuevo." };
  }
}

/**
 * Borra grupos y fixture (sin tocar equipos/jugadores/pagos) para poder
 * editar "Equipos máximos" / "Cantidad de grupos" / "Equipos por grupo" —
 * esos campos quedan bloqueados mientras existan grupos o partidos.
 */
export async function clearGroupsAction(): Promise<{ ok?: boolean; message?: string; error?: string }> {
  const admin = await requireRole("ADMIN");
  const hdrs = await headers();
  const ip = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  const t = await getActiveTournament();
  try {
    await clearGroupsAndFixture(t.id, { userId: admin.id, ip });
  } catch (err) {
    if (err instanceof GroupsError) return { error: err.message };
    throw err;
  }
  revalidatePath("/admin/configuracion");
  revalidatePath("/admin/torneo");
  revalidatePath("/admin/torneo/grupos");
  revalidatePath("/admin");
  revalidatePath("/torneo");
  return { ok: true, message: "Grupos y fixture borrados. Ya podés cambiar equipos/grupos." };
}

export interface ResetState {
  ok?: boolean;
  error?: string;
  summary?: { teams: number; matches: number; groups: number; cups: number };
}

/**
 * Vacía el torneo para una edición nueva. `confirmText` tiene que coincidir
 * exacto con el nombre del torneo — la UI ya lo exige para habilitar el
 * botón, pero se revalida acá server-side (nunca confiar solo en el cliente
 * para algo tan destructivo e irreversible).
 */
export async function resetTournamentAction(confirmText: string): Promise<ResetState> {
  const admin = await requireRole("ADMIN");
  const hdrs = await headers();
  const ip = hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;

  const t = await getActiveTournament();
  if (confirmText.trim() !== t.name) {
    return { error: "El nombre no coincide. No se borró nada." };
  }

  const summary = await resetTournament(t.id, { userId: admin.id, ip });
  revalidatePath("/admin/configuracion");
  revalidatePath("/admin/torneo");
  revalidatePath("/admin/equipos");
  revalidatePath("/admin");
  revalidatePath("/");
  revalidatePath("/torneo");
  return { ok: true, summary };
}
