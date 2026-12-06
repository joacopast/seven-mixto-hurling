/**
 * Carga la lista de árbitros (lista-arbitros.pdf de Joaco) y los cruza por
 * nombre con los jugadores ya registrados en el torneo activo, para que el
 * árbitro quede ligado a su equipo (y así el sistema no lo ofrezca para
 * arbitrar en las tandas donde su propio equipo juega).
 *
 * Se puede correr más de una vez sin duplicar nada: un árbitro que ya
 * existe en la base y ya quedó ligado a un equipo no se toca; uno que ya
 * existe pero quedó "externo" se vuelve a intentar cruzar (por si el
 * matching mejoró, o se cargaron jugadores nuevos después) y, si ahora
 * encuentra un equipo, se actualiza en vez de crearse de nuevo.
 *
 * Por default corre en modo DRY RUN (no escribe nada, solo imprime el
 * reporte de qué haría). Para aplicar de verdad: pasar --apply.
 *
 *   DATABASE_URL=... npx tsx scripts/import-referees.ts            # dry run
 *   DATABASE_URL=... npx tsx scripts/import-referees.ts --apply    # aplica
 */

// `lib/services/referees.ts` (y sus dependencias) importan "server-only",
// que explota fuera de Next.js. Lo neutralizamos antes de requerir nada más.
const Module = require("module");
const originalLoad = Module._load;
Module._load = function (request: string, ...args: unknown[]) {
  if (request === "server-only") return {};
  return originalLoad.apply(this, [request, ...args]);
};

// `import` se compila a un require hoisteado al tope del archivo por esbuild
// (tsx), lo que correría antes del parche de arriba — por eso estos van con
// require() literal, que sí respeta el orden real del código.
const { PrismaClient } = require("@prisma/client");
const { createReferee } = require("../lib/services/referees");
const { ACTIVE_TOURNAMENT_SLUG } = require("../lib/config");

const db = new PrismaClient();

// Transcripta tal cual de "Lista de arbitros.pdf". La columna "tira" (A/B/C/
// CAB) es la organización propia de Joaco para imprimir la lista — no tiene
// un campo equivalente en el modelo de datos actual, así que no se guarda;
// si hace falta más adelante (por ejemplo, para repartir árbitros por franja
// horaria) se puede agregar como campo de `Referee`.
const REFEREES: string[] = [
  // Tira A
  "Maria del Rosario Aleman",
  "Victoria Nataly Argenio",
  "Clara Burgos",
  "Pilar Carratti",
  "Barbara Carriles",
  "Martina Dalcin",
  "Valentina De la Cruz",
  "Martina Diaz Vultaggio",
  "Renata Dos Reis",
  "Maria Farina",
  "Ines Fridrich",
  "Sofia Gandola",
  "Valentina Godoy",
  "Mercedes Gomez Fuentealba",
  "Clara Geoghegan",
  "Paulina Victoria Goñi",
  "Aldana Belen Nagano",
  "Lujan Parini",
  "Mora Pascarella",
  "Lola Paul",
  "Paulina Plaza Maison",
  "Camila Rubino",
  "Brisa Sanchez",
  "Olivia Trabattoni",
  "Juana Stocker",
  // Tira B
  "belu de luca rijter",
  "catalina ramiro",
  "bianca benitez",
  "samira rojas",
  "emma povilonis",
  "jochi caratti",
  "mora martinez",
  "cata sobrado",
  "coti petruelo",
  "guada lorenzo",
  "tizi iametti",
  "ludmi garcia",
  "manu lopez",
  "anna olivera",
  "Cande yeza",
  "anita paul",
  "charo hormachea",
  "guadalupe fernandes",
  "Candelaria pini",
  "fava uma",
  // Tira C
  "Carola Buscalia",
  "Julia Cabral",
  "Giuliana Delgadillo",
  "Manuela Dubuc",
  "Caterina Ferrari",
  "Martina Fink",
  "Lucia Freschi",
  "Candela Guerta",
  "Martina Gonzalez Carman",
  "Melanie Gonzalez",
  "Victoria Hatum",
  "Catalina Izurieta",
  "Luna Ledesma",
  "Magdalena Lopez",
  "Valentina Porco",
  "Felicitas Rodriguez Ribas",
  "Juanita Seeber",
  "Agustina Sourrouille",
  "Malena Valdez",
  // Tira CAB
  "Mateo Lucas Barquero Salimbeni",
  "Fausto Bertinat Gonnet",
  "Francisco Buffoni",
  "Octavio Burgos",
  "Bautista Camerlinckx",
  "Dante Caminiti",
  "GianLuca Carlucci",
  "Cirilo Cippitelli",
  "Santiago Cocina",
  "Martin Coll",
  "Tomas Coronel",
  "Tadeo Doherty",
  "pedro Firenze",
  "Pedro Forti",
  "Marc Ganly",
  "Hani Jaller",
  "Santhino Mariani",
  "Marcos Massa",
  "Santos Milito",
  "Juan Diego Ortiz",
  "Joaquin Pastor",
  "Santiago Julio Quaranta",
  "Lucas Robert",
  "Juan Martin Romo",
  "Agustin Ryan",
  "Juan Ignacio Catan",
  "Pedro Ayerdi",
  "Thiago La Cortiglia",
  "Agustin Prieto",
  "Felipe Segundo Shinya",
  "Gonzalo Yanello",
  "Lucio Benitez",
  "Agusto Bermudez Harris",
  "Lautaro Cohort",
  "mateo gabriel De la Cruz",
  "Juan Manuel Garcia",
  "Tomas Gomez Fuentealba",
  "Gaspar Lezcano",
  "Agustin Parini Silvetti",
  "Franco Schmidt",
];

function normalize(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenKey(s: string): string {
  return normalize(s).split(" ").filter(Boolean).sort().join(" ");
}

function tokenize(s: string): string[] {
  return normalize(s).split(" ").filter(Boolean);
}

/** Distancia de Levenshtein — para tolerar errores de tipeo de una letra (p. ej. "gonet" vs "gonnet"). */
function levenshtein(a: string, b: string): number {
  const dp: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [
    i,
    ...new Array(b.length).fill(0),
  ]);
  for (let j = 0; j <= b.length; j++) dp[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i]![j] =
        a[i - 1] === b[j - 1]
          ? dp[i - 1]![j - 1]!
          : 1 + Math.min(dp[i - 1]![j]!, dp[i]![j - 1]!, dp[i - 1]![j - 1]!);
    }
  }
  return dp[a.length]![b.length]!;
}

/** Dos tokens "son el mismo" si son iguales, o difieren por un solo error de tipeo (solo para tokens de 4+ letras, para no confundir "de"/"la" entre sí). */
function tokensMatch(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length >= 4 && b.length >= 4 && levenshtein(a, b) <= 1) return true;
  return false;
}

function containsAllTokens(needle: string[], haystack: string[]): boolean {
  return needle.every((n) => haystack.some((h) => tokensMatch(n, h)));
}

/**
 * Qué tan bien "matchean" dos nombres, pensado para el caso real: la lista de
 * árbitros a veces tiene el nombre acortado (sin el segundo apellido) o con
 * algún error de tipeo respecto del nombre completo cargado en el padrón de
 * jugadores. Devuelve:
 *   1    -> mismo nombre (incluso en otro orden)
 *   0.9  -> uno de los dos nombres está contenido en el otro, token a token
 *           (ej. "Fausto Bertinat" ⊆ "Fausto Bertinat Gonnet") — confiable,
 *           se liga directo.
 *   0.5  -> coincidencia parcial (al menos 2 tokens en común) pero no total
 *           — no se liga solo, se marca para revisar a mano.
 *   0    -> sin relación.
 */
function matchScore(refTokens: string[], playerTokens: string[]): number {
  if ([...refTokens].sort().join(" ") === [...playerTokens].sort().join(" ")) return 1;

  const [shorter, longer] =
    refTokens.length <= playerTokens.length ? [refTokens, playerTokens] : [playerTokens, refTokens];

  if (shorter.length >= 2 && containsAllTokens(shorter, longer)) return 0.9;

  const matchedCount = shorter.filter((s) => longer.some((l) => tokensMatch(s, l))).length;
  if (shorter.length >= 2 && matchedCount >= 2 && matchedCount / shorter.length >= 0.5) return 0.5;

  return 0;
}

async function main() {
  const apply = process.argv.includes("--apply");

  const tournament = await db.tournament.findUniqueOrThrow({
    where: { slug: ACTIVE_TOURNAMENT_SLUG },
  });

  const players = await db.player.findMany({
    where: { tournamentId: tournament.id },
    include: { team: { select: { id: true, name: true } } },
  });

  const existing = await db.referee.findMany({
    where: { tournamentId: tournament.id },
    select: { id: true, name: true, teamId: true },
  });
  type ExistingReferee = { id: string; name: string; teamId: string | null };
  const existingByNormName = new Map<string, ExistingReferee>(
    existing.map((r: ExistingReferee): [string, ExistingReferee] => [normalize(r.name), r]),
  );

  const playerTokens = players.map((p: { teamId: string; team: { name: string }; firstName: string; lastName: string }) => ({
    teamId: p.teamId,
    teamName: p.team.name,
    tokens: tokenize(`${p.firstName} ${p.lastName}`),
  }));

  /** Mejor equipo que matchea un nombre, o null si no hay coincidencia confiable (no ambigua). */
  function bestMatch(name: string): { teamId: string | null; note: string; bucket: string } {
    const refTokens = tokenize(name);

    // Mejor score por equipo (si varios jugadores del mismo equipo matchean,
    // nos quedamos con el mejor; lo que importa es el equipo, no la persona).
    const byTeam = new Map<string, { score: number; teamName: string }>();
    for (const p of playerTokens) {
      const score = matchScore(refTokens, p.tokens);
      if (score === 0) continue;
      const prev = byTeam.get(p.teamId);
      if (!prev || score > prev.score) byTeam.set(p.teamId, { score, teamName: p.teamName });
    }

    const best = Math.max(0, ...[...byTeam.values()].map((v) => v.score));
    const topTeams = [...byTeam.entries()].filter(([, v]) => v.score === best);

    if (topTeams.length === 0) {
      return { teamId: null, note: "externo (sin coincidencia, siempre disponible)", bucket: "external" };
    }
    if (topTeams.length > 1) {
      const teamNames = topTeams.map(([, v]) => v.teamName).join(", ");
      return {
        teamId: null,
        note: `REVISAR (coincide por igual con varios equipos: ${teamNames}) — queda externo por ahora`,
        bucket: "revisar",
      };
    }
    const [tid, v] = topTeams[0]!;
    if (best === 1) return { teamId: tid, note: `LIGADO a ${v.teamName} (coincidencia exacta)`, bucket: "exact" };
    if (best === 0.9) return { teamId: tid, note: `LIGADO a ${v.teamName} (nombre acortado/variante)`, bucket: "partial" };
    return {
      teamId: null,
      note: `REVISAR (posible coincidencia parcial con ${v.teamName}, no es suficientemente clara) — queda externo por ahora`,
      bucket: "revisar",
    };
  }

  let linkedExact = 0;
  let linkedPartial = 0;
  let revisar = 0;
  let external = 0;
  let relinked = 0;
  let unchanged = 0;

  for (const name of REFEREES) {
    const already = existingByNormName.get(normalize(name));

    if (already) {
      if (already.teamId) {
        // Ya está ligado a un equipo — no lo tocamos (puede venir de este
        // script o de una asignación manual hecha después desde la UI).
        unchanged++;
        continue;
      }
      // Ya existe pero quedó externo: probamos de nuevo con el matching
      // actual (por si mejoró el algoritmo, o se cargaron jugadores nuevos).
      const match = bestMatch(name);
      if (match.teamId) {
        console.log(`${name} -> RE-${match.note}`);
        relinked++;
        if (apply) await db.referee.update({ where: { id: already.id }, data: { teamId: match.teamId } });
      } else {
        unchanged++;
      }
      continue;
    }

    const match = bestMatch(name);
    if (match.teamId) {
      if (match.bucket === "exact") linkedExact++;
      else linkedPartial++;
    } else if (match.bucket === "revisar") revisar++;
    else external++;

    console.log(`${name} -> ${match.note}`);

    if (apply) {
      await createReferee(tournament.id, { name, teamId: match.teamId });
    }
  }

  console.log("\n--- resumen ---");
  console.log(`Total en la lista: ${REFEREES.length}`);
  console.log(`Nuevos ligados — coincidencia exacta: ${linkedExact}`);
  console.log(`Nuevos ligados — nombre acortado/variante: ${linkedPartial}`);
  console.log(`Nuevos a revisar a mano (quedan externos): ${revisar}`);
  console.log(`Nuevos externos (sin coincidencia): ${external}`);
  console.log(`Ya existían y se re-ligaron ahora: ${relinked}`);
  console.log(`Ya existían, sin cambios: ${unchanged}`);
  console.log(apply ? "\nAplicado: se creó/actualizó en la base." : "\nDRY RUN: no se escribió nada. Correr con --apply para aplicar.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
