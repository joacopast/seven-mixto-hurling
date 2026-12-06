"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requireRole } from "@/lib/auth/guards";
import { getActiveTournament } from "@/lib/tournament/queries";
import {
  createReferee,
  deleteReferee,
  assignReferee,
  RefereeError,
} from "@/lib/services/referees";

export interface ActionState {
  ok?: boolean;
  error?: string;
}

async function ctx() {
  const admin = await requireRole("ADMIN");
  const hdrs = await headers();
  return { userId: admin.id, ip: hdrs.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null };
}

function revalidate() {
  revalidatePath("/admin/torneo/arbitros");
  revalidatePath("/admin/torneo/resultados");
}

export async function addRefereeAction(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const c = await ctx();
  const t = await getActiveTournament();
  const name = String(formData.get("name") ?? "").trim();
  const teamId = String(formData.get("teamId") ?? "").trim() || null;
  try {
    await createReferee(t.id, { name, teamId }, c);
    revalidate();
    return { ok: true };
  } catch (err) {
    if (err instanceof RefereeError) return { error: err.message };
    throw err;
  }
}

export async function removeRefereeAction(refereeId: string): Promise<ActionState> {
  const c = await ctx();
  try {
    await deleteReferee(refereeId, c);
    revalidate();
    return { ok: true };
  } catch (err) {
    if (err instanceof RefereeError) return { error: err.message };
    throw err;
  }
}

export async function assignRefereeAction(slotId: string, refereeId: string | null): Promise<ActionState> {
  const c = await ctx();
  try {
    await assignReferee(slotId, refereeId, c);
    revalidate();
    return { ok: true };
  } catch (err) {
    if (err instanceof RefereeError) return { error: err.message };
    throw err;
  }
}
