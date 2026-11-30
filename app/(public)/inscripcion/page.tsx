import type { Metadata } from "next";
import Link from "next/link";
import { db } from "@/lib/db";
import { getActiveTournament, getCapacity, registrationIsOpen } from "@/lib/tournament/queries";
import { Card, ButtonLink } from "@/components/ui";
import { Wizard, type WizardConfig } from "./wizard";
import { WaitlistForm } from "./waitlist-form";

/** Contacto manual para lista de espera mientras las inscripciones están cerradas. */
const CLOSED_WAITLIST_CONTACT_NAME = "Eugenia Caratti";
const CLOSED_WAITLIST_PHONE_DIGITS = "5491133202359";
const CLOSED_WAITLIST_PHONE_LABEL = "+54 9 11 3320-2359";
const CLOSED_WAITLIST_MESSAGE = "¡Hola! Quiero anotarme en la lista de espera del Seven Mixto.";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Inscribí a tu equipo",
  description: "Inscripción online al torneo Seven Mixto Hurling. Cargá tu equipo, tu plantel y pagá por transferencia.",
};

const INCLUSIONS_FALLBACK = [
  "1 súper pancho por jugador",
  "Acceso a vestuarios",
  "Fruta e hidratación",
  "Sorteos",
  "Descuento exclusivo para el after",
  "Fotógrafos",
  "Fútbol, tenis y parrilla",
];

export default async function InscripcionPage() {
  const tournament = await getActiveTournament();
  const config = tournament.config!;
  const capacity = await getCapacity();
  const open = registrationIsOpen(tournament);
  const takenTeams = await db.team.findMany({
    where: { tournamentId: tournament.id, registrationStatus: { not: "CANCELLED" } },
    select: { name: true },
  });
  const takenCountries = takenTeams.map((t) => t.name);

  if (!open) {
    const waitlistWhatsapp = `https://wa.me/${CLOSED_WAITLIST_PHONE_DIGITS}?text=${encodeURIComponent(CLOSED_WAITLIST_MESSAGE)}`;

    return (
      <Shell>
        <h1 className="font-display text-3xl font-semibold text-ink sm:text-4xl">
          Las inscripciones están cerradas
        </h1>
        <p className="mt-3 text-ink-soft">
          Ya se cerró el período de inscripción para {tournament.edition}. Seguí las redes del
          club para enterarte de la próxima apertura.
        </p>

        <Card className="mt-8 border-pop/30 bg-pop/5 text-left">
          <p className="font-mono text-[11px] uppercase tracking-wider text-pop-soft">
            ¿Te quedaste afuera?
          </p>
          <p className="mt-2 text-sm text-ink">
            Anotate en la lista de espera mandando un mensaje a{" "}
            <span className="font-semibold text-paper">{CLOSED_WAITLIST_CONTACT_NAME}</span> — si
            se abren más cupos, te contactamos.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <ButtonLink href={waitlistWhatsapp} target="_blank" rel="noopener noreferrer">
              Escribir por WhatsApp
            </ButtonLink>
            <a
              href={`tel:+${CLOSED_WAITLIST_PHONE_DIGITS}`}
              className="font-mono text-sm text-ink-soft underline decoration-dotted hover:text-ink"
            >
              {CLOSED_WAITLIST_PHONE_LABEL}
            </a>
          </div>
        </Card>

        <Link href="/torneo" className="mt-6 inline-block text-accent underline">
          Ver estado del torneo
        </Link>
      </Shell>
    );
  }

  if (capacity.isFull) {
    return (
      <Shell>
        <h1 className="font-display text-3xl font-semibold text-ink">Cupos completos</h1>
        <p className="mt-3 text-ink-soft">
          Se llenaron los {capacity.maxTeams} equipos. Podés sumarte a la lista de espera: si se
          libera un lugar, te avisamos por email y te habilitamos el pago.
        </p>
        <div className="mt-8 max-w-md">
          <WaitlistForm takenCountries={takenCountries} />
        </div>
      </Shell>
    );
  }

  const inclusions = config.inclusionsList.length ? config.inclusionsList : INCLUSIONS_FALLBACK;

  const wizardConfig: WizardConfig = {
    takenCountries,
    basePlayers: config.basePlayers,
    earlyPrice: config.earlyPrice,
    latePrice: config.latePrice,
    extraPlayerPrice: config.extraPlayerPrice,
    priceChangeAtISO: config.priceChangeAt.toISOString(),
    paymentSurchargeBp: config.paymentSurchargeBp,
    minPlayers: config.minPlayers,
    maxPlayers: config.maxPlayers,
    playersOnField: config.playersOnField,
    maxMenOnField: config.maxMenOnField,
    minPlayerAge: config.minPlayerAge,
    tournamentStartISO: (tournament.startDate ?? config.priceChangeAt).toISOString(),
    inclusions,
  };

  return (
    <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
      <div className="mb-8">
        <p className="font-mono text-xs uppercase tracking-wide text-ink-faint">{tournament.edition}</p>
        <h1 className="mt-1 font-display text-3xl font-semibold text-ink sm:text-4xl">
          Inscribí a tu equipo
        </h1>
        <p className="mt-2 text-sm text-ink-soft">
          {capacity.available} cupos disponibles de {capacity.maxTeams}.
        </p>
      </div>
      <Wizard config={wizardConfig} />
    </div>
  );
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-20 text-center sm:px-6">{children}</div>
  );
}
