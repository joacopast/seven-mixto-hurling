/**
 * Carga la lista de árbitros (lista-arbitros.pdf de Joaco) y los cruza por
 * nombre con los jugadores ya registrados en el torneo activo, para que el
 * árbitro quede ligado a su equipo (y así el sistema no lo ofrezca para
 * arbitrar en las tandas donde su propio equipo juega).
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
    select: { name: true },
  });
  const existingNames = new Set(existing.map((r: { name: string }) => normalize(r.name)));

  let linked = 0;
  let ambiguous = 0;
  let external = 0;
  let skippedDuplicate = 0;

  for (const name of REFEREES) {
    if (existingNames.has(normalize(name))) {
      console.log(`= ya existe, salteado: ${name}`);
      skippedDuplicate++;
      continue;
    }

    const normRef = normalize(name);
    const tokenRef = tokenKey(name);
    const matches = players.filter((p: { firstName: string; lastName: string }) => {
      const full = `${p.firstName} ${p.lastName}`;
      return normalize(full) === normRef || tokenKey(full) === tokenRef;
    });
    const teamIds = new Set(matches.map((p: { teamId: string }) => p.teamId));

    let teamId: string | null = null;
    let note: string;
    if (teamIds.size === 1) {
      const team = matches[0]!.team;
      teamId = team.id;
      note = `-> LIGADO a ${team.name}`;
      linked++;
    } else if (teamIds.size > 1) {
      const teamNames = [...new Set(matches.map((p: { team: { name: string } }) => p.team.name))].join(", ");
      note = `-> AMBIGUO (coincide con jugadores de varios equipos: ${teamNames}) — queda externo, revisar a mano`;
      ambiguous++;
    } else {
      note = "-> externo (sin coincidencia, siempre disponible)";
      external++;
    }

    console.log(`${name} ${note}`);

    if (apply) {
      await createReferee(tournament.id, { name, teamId });
    }
  }

  console.log("\n--- resumen ---");
  console.log(`Total en la lista: ${REFEREES.length}`);
  console.log(`Ligados a un equipo: ${linked}`);
  console.log(`Ambiguos (quedan externos, revisar): ${ambiguous}`);
  console.log(`Externos (sin coincidencia): ${external}`);
  console.log(`Ya existían (salteados): ${skippedDuplicate}`);
  console.log(apply ? "\nAplicado: se crearon los árbitros en la base." : "\nDRY RUN: no se escribió nada. Correr con --apply para aplicar.");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
