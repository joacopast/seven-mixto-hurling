import { NextResponse, type NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth/guards";
import { getActiveTournament } from "@/lib/tournament/queries";
import { getFixtureExportData } from "@/lib/services/fixture-export";
import { toFixtureGridXlsx } from "@/lib/xlsx";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    const url = new URL("/staff", req.url);
    url.searchParams.set("callbackUrl", "/admin/torneo/arbitros");
    return NextResponse.redirect(url);
  }
  if (user.role !== "ADMIN") {
    return NextResponse.redirect(new URL("/", req.url));
  }

  const tournament = await getActiveTournament();
  const { fieldLabels, rows } = await getFixtureExportData(tournament.id);
  const xlsx = await toFixtureGridXlsx(fieldLabels, rows);

  return new NextResponse(xlsx as BodyInit, {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="fixture-${tournament.slug}.xlsx"`,
    },
  });
}
