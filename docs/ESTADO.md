# Seven Mixto — estado del desarrollo

Detalle de lo implementado por fase (movido desde CLAUDE.md para no cargarlo en cada sesión).

Fase 1: schema completo, auth, inscripción (wizard → `Registration` en `PENDING_PAYMENT`),
portal del equipo, panel admin (resumen, equipos, buscar, cambiar estado, export CSV),
lista de espera, motor de precios y validación de plantel con tests.

Fase 2: Mercado Pago Checkout Pro. `lib/payments/mercadopago.ts` (cliente REST + firma webhook),
`lib/services/payment.ts` (`createCheckoutForRegistration`, `applyMpPayment` core, webhook
idempotente vía `WebhookEvent`, `reconcilePendingPayments`). Rutas `/api/webhooks/mercadopago`,
`/api/cron/reconcile-payments` (`CRON_SECRET`, Vercel Cron en `vercel.json`),
`/api/registrations/[id]/status`. Página `/inscripcion/pago/[id]` (checkout + poller) y
`/admin/pagos`. Sin `MP_ACCESS_TOKEN` degrada a "pago no habilitado" sin romperse.
El webhook re-consulta SIEMPRE el pago a la API de MP; nunca confía en el body.

Fase 3: motor puro de torneo en `lib/tournament/` — `standings.ts` (tabla), `tiebreakers.ts`
(cascada configurable con mini-tabla H2H y sorteo determinista por hash), `group-fixture.ts`
(round-robin círculo + balance de localía), `scheduler.ts` (empaqueta grupo-fechas en tandas
sin choque de equipo). Servicios `lib/services/groups.ts` (sorteo auto serpiente/manual,
`saveGroupAssignment`, `generateGroupPhaseFixture`) y `lib/services/results.ts`
(`setGroupMatchResult` → recalcula GroupTeam en la misma transacción; corregir un resultado
reordena el grupo). Admin `/admin/torneo` (pipeline de pasos), `/admin/torneo/grupos`
(editor), `/admin/torneo/resultados` (carga inline). Público `/torneo` muestra grupos con
posiciones (dots Oro/Plata/Bronce/Madera) + horarios/resultados por tanda.

Fase 4: `lib/tournament/cups.ts` (`assignCups`: 1º→Oro … 4º→Madera, siembra por rendimiento)
y `bracket.ts` (`buildSingleElimBracket(size)` genérico, siembra canónica, `resolveBracket`).
`lib/services/cups.ts` — `generateCups` (crea Cup + Bracket + BracketMatch + Match, octavos con
equipos, resto TBD, agenda ronda por ronda; atómico y reversible sin resultados) y
`setCupMatchResult` (goles / penales si empata / walkover → `winnerTeamId` → propaga al
`feedsWinnerTo`; si el downstream ya tenía resultado exige `confirmCascade` y limpia la rama;
la final marca campeón/subcampeón/3os y cierra el torneo). Admin `/admin/torneo/copas`,
público `/torneo` con `<BracketView>` (columnas por ronda, scroll horizontal en mobile).

Fase 5: `lib/services/config.ts` (config del torneo editable — precios en pesos↔centavos,
recargo %↔bp, tiebreakers, contenido; bloquea equipos/grupos si ya hay estructura; warnings).
`lib/services/admin-teams.ts` (alta/edición de equipo, alta/baja de jugador con anti-duplicado,
eliminación con guarda de partidos, asignar seed). `waitlist.ts` extendido: `promoteWaitlistEntry`
+ `autoPromoteWaitlist` (expira invitaciones vencidas, llena cupos) + cron `/api/cron/waitlist`.
UI: `/admin/configuracion` (form completo), `/admin/equipos/nuevo`, edición + jugadores en
`/admin/equipos/[id]`, `/admin/espera`, `/admin/auditoria` (log navegable con filtros).

Fase 6: notificaciones por email reales — `lib/email/templates.ts` (un render HTML/texto por
`NotificationType`, on-brand) + `lib/services/notification-dispatch.ts`
(`dispatchQueuedNotifications`: toma la cola `Notification(status=QUEUED)`, resuelve
destinatario, envía por Resend, marca SENT/FAILED/SKIPPED). Cron `/api/cron/notifications`
(cada 5 min): encola `MATCH_UPCOMING` para partidos que arrancan en 20–45 min y despacha la
cola. `registration.create` y `groups.publishGroups` ahora encolan `REGISTRATION_CONFIRMED` y
`FIXTURE_PUBLISHED`. Portal `/mi-equipo` ampliado con partidos propios, horario/cancha/rival,
resultado y grupo/copa en vivo (`lib/tournament/team-view.ts`). SEO: `robots.ts`, `sitemap.ts`,
`opengraph-image.tsx`. E2E: `playwright.config.ts` + `tests/e2e/` contra `npm run start`.
**Acceso staff**: login `/staff` con usuario/contraseña (`lib/auth/staff.ts`) — ver sección
arriba; resuelve que `/admin` dependiera únicamente del magic link (que no llega si Resend no
está configurado).

Nota tests: los de integración comparten una DB → corren en serie (`fileParallelism: false`).

Cambio de medio de pago (post Fase 6): se reemplazó Mercado Pago como medio de pago
principal por **transferencia bancaria manual** — cobraba mucha comisión. Mercado Pago
queda implementado y testeado pero apagado por defecto.

- Schema: `TournamentConfig.paymentMethod` (`MANUAL_TRANSFER` default | `MERCADOPAGO`) +
  `bankHolderName/bankCuit/bankName/bankAlias/bankCbu/whatsappPhone/whatsappMessageTemplate`.
  `PaymentProvider` suma `MANUAL_TRANSFER`; `Payment.mpPreferenceId` ahora opcional
  (nulo en transferencias); `Payment.confirmedById`. Migración `manual_payment_method`.
- `lib/tournament/whatsapp.ts` (puro): `normalizePhone`, `renderWhatsAppMessage`
  (placeholders `{team}`/`{amount}`), `buildWhatsAppLink` → link `wa.me` con texto
  precargado. Con tests.
- `lib/services/payment.ts` → `confirmManualPayment(registrationId, {note}, ctx)`: crea
  un `Payment` provider `MANUAL_TRANSFER` con `amount = Registration.totalAmount` (nunca
  un monto tipeado a mano), confirma la inscripción, misma guarda de sobrecupo que
  `applyMpPayment` (→ `WAITLISTED_OVERBOOK` si ya no hay cupo), encola `PAYMENT_APPROVED`
  + `TEAM_APPROVED`, auditoría `payment.manual.confirm`. Idempotente si ya estaba
  confirmado; rechaza sobre una inscripción `CANCELLED`.
- UI: `/admin/configuracion` tiene la sección "Medio de pago" (radio + datos bancarios +
  WhatsApp + plantilla de mensaje, con warnings si falta algo). `/admin/equipos/[id]` y
  `/admin/pagos` (sección "Pendientes de confirmar", con link directo a WhatsApp del
  equipo) tienen el botón "Confirmar pago recibido". La página pública
  `/inscripcion/pago/[id]` muestra alias/CBU copiables + botón "Enviar comprobante por
  WhatsApp" cuando `paymentMethod = MANUAL_TRANSFER`; si se reactivara Mercado Pago,
  muestra el flujo de checkout de siempre. Copy de home/wizard/reglamento actualizado
  para no nombrar Mercado Pago.
- `seed.ts`: `paymentMethod: MANUAL_TRANSFER`, `paymentSurchargeBp: 0` (antes 6%, era el
  recargo de MP), datos bancarios en placeholder — **hay que cargar los reales en
  `/admin/configuracion` antes de abrir inscripciones**.

148 tests verdes.

Deploy (2026-10-14): Vercel Hobby + Neon + GitHub (`github.com/joacopast/seven-mixto-hurling`).
Vercel Hobby no permite Cron Jobs nativos más seguidos que 1/día (bloquea el deploy entero
si `vercel.json` los define) — por eso `vercel.json` quedó sin `crons` y los tres endpoints
(`/api/cron/notifications` cada 5 min, `/api/cron/reconcile-payments` cada hora,
`/api/cron/waitlist` cada 30 min) hay que pegarles desde un pinger externo gratuito
(cron-job.org) con header `Authorization: Bearer <CRON_SECRET>`. Al pasar a Vercel Pro antes
del evento, se puede volver a poner el `crons` nativo (está en el historial de git) y dar de
baja el pinger externo. `DIRECT_URL` se agregó al datasource de Prisma — `DATABASE_URL`
corre con el pooler de Neon en runtime, `DIRECT_URL` (sin pooler) solo la usa `prisma migrate`.

Manual de uso para la organización: `docs/manual-organizacion.html`, publicado como
Artifact (https://claude.ai/artifact/3ffBmjArdGrBckc4Jq8DQx) — login de staff, mapa del
panel, checklist antes de abrir inscripción, confirmar pagos por transferencia, lista de
espera, armar grupos/fixture/copas, auditoría, día del evento y FAQ.

Email (2026-10-14): se reemplazó Resend por SMTP genérico (`lib/email/send.ts` con
nodemailer, `lib/auth/index.ts` usa el provider `Nodemailer` de next-auth, id
`"nodemailer"` — ambos `signIn()` del magic link se actualizaron) — evita comprar y
verificar un dominio propio solo para mandar emails. Se probó Gmail primero pero esa
cuenta de Gmail no dejó activar verificación en 2 pasos (cuenta restringida/Workspace) —
se terminó usando **Brevo** (ex-Sendinblue, free, 300 emails/día), que solo pide
verificar el email remitente con un click, sin DNS. Config en producción:
`SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=587`. Sin `SMTP_USER`/`SMTP_PASS` el magic
link se imprime en consola, igual que antes.

**Gotcha de Brevo que costó varias vueltas:** el `SMTP_USER` NO es el email de la cuenta
de Brevo — es un id generado que se ve en SMTP & API → pestaña SMTP, campo "Iniciar
sesión" (formato `xxxxxxx@smtp-brevo.com`). Usar el email de cuenta ahí da siempre
`535 Authentication failed`, con cualquier clave. También existe un aviso de "IPs no
autorizadas" en Brevo (relevante solo si se deja esa restricción activa; Vercel no tiene
IP de salida fija en el plan free, así que esa restricción se desactivó).

Deploy verificado end-to-end (2026-10-14): inscripción real contra producción con
Playwright, equipo ficticio, responsable con email real → confirmado en los logs de
Vercel (`vercel logs`) que el envío SMTP salió sin error tras corregir el `SMTP_USER`.
Si en algún momento se compra un dominio, Resend (u otro proveedor) se puede reactivar
reemplazando el transporte de `sendEmail` sin tocar el resto de la app.

Crons (2026-10-14): los 3 pings externos quedaron armados en cron-job.org vía su API
(console.cron-job.org) — `notifications` cada 5 min, `reconcile-payments` cada hora,
`waitlist` cada 30 min, cada uno con header `Authorization: Bearer <CRON_SECRET>`.
El `CRON_SECRET` se regeneró una vez (el original nunca se guardó, a propósito) y se
verificó con un curl directo al endpoint antes de configurar los jobs. Al pasar a
Vercel Pro, se puede volver al `crons` nativo de `vercel.json` (ver más arriba) y
deshabilitar/borrar estos 3 jobs en cron-job.org.

Finalizar torneo + podio (2026-10-14): el torneo **ya se auto-finaliza** al cargar la
última final de las 4 copas (`setCupMatchResult` en `lib/services/cups.ts`, línea ~474 —
no hizo falta agregar esto, ya estaba). Lo que sí se agregó: paso 6 en `/admin/torneo`
que muestra el podio (🥇🥈🥉) de las 4 copas cuando está FINISHED, y "Reabrir (corregir
resultado)" por si hace falta corregir algo después de finalizado (vuelve a
`CUPS_IN_PROGRESS`). El botón "Reabrir inscripción" ya existía también (paso 1, visible
con inscripción cerrada) — no hizo falta agregarlo. `getCupsWithBrackets` ahora trae
también `thirdPlaceNames` (antes solo campeón/subcampeón); nuevo
`TournamentPodium`/`CupPodium` en `components/bracket-view.tsx`, reusado en
`/admin/torneo` y en `/torneo` (sección "🏆 Resultados finales").

Vaciar torneo para una edición nueva (2026-10-14): `/admin/configuracion` → "Zona de
peligro" — borra equipos, jugadores, inscripciones, pagos, grupos, copas, llaves y
partidos del torneo activo; `Tournament`/`TournamentConfig` quedan (mismo id/slug),
status vuelve a `SETUP`. El `AuditLog` de la edición anterior NO se borra (su FK a
Tournament es `ON DELETE SET NULL`), queda como historial. Requiere escribir el nombre
exacto del torneo para habilitar el botón (`app/(admin)/admin/configuracion/danger-zone.tsx`),
revalidado server-side (`resetTournamentAction`). Servicio: `lib/services/reset.ts`
(`resetTournament`) — probado en `tests/integration/reset.test.ts` contra un torneo
completo (16 equipos, 4 grupos, 4 copas jugadas hasta la final) confirmando que se puede
armar un torneo nuevo desde cero después.

Edición de plantel desde el portal del equipo (2026-10-14): en `/mi-equipo` el
responsable ahora puede corregir los datos de un jugador ya cargado (nombre, documento,
fecha de nacimiento, género, camiseta, "juega/no juega") — **no agrega ni saca
jugadores**, así que no toca el precio de la inscripción (eso queda para otra etapa,
discutido pero no implementado: requeriría modelar un saldo pendiente distinto del
monto ya confirmado). `lib/services/admin-teams.ts` → `updatePlayer` (función genérica,
valida documento duplicado dentro del equipo); `lib/services/roster-self.ts` →
`updateMyPlayer` envuelve esa función para el caso del responsable: chequea que el
jugador sea de su equipo, que `TournamentConfig.rosterLockAt` no haya pasado, y la edad
mínima contra `tournament.startDate`. UI: `app/(team)/mi-equipo/player-row.tsx`
(fila con edición inline). Probado en `tests/integration/roster-self.test.ts` (6 tests:
edición ok, equipo ajeno, documento duplicado, plantel bloqueado, plantel sin bloquear,
edad mínima).

Torneo formato mundial — equipos son países (2026-10-14): decisión de negocio nueva,
cambia el modelo de equipo de raíz. `lib/countries.ts` — 195 países (193 ONU + Vaticano +
Palestina) en español (exónimos RAE/Fundéu: Catar, Baréin, Bangladés, Birmania, etc.),
cada uno con su código ISO 3166-1 alfa-3. El nombre del equipo (`Team.name`) ahora **tiene
que ser** uno de esos países — se valida con `isCountryName()` en los 3 lugares donde se
crea/edita un equipo: inscripción pública (`lib/services/registration.ts`), alta/edición
admin (`lib/services/admin-teams.ts`) y lista de espera (`lib/services/waitlist.ts`). Un
país, un equipo: los tres chequean que ese país no esté ya anotado (`registrationStatus
!= CANCELLED`) y tiran `DUPLICATE_TEAM`/`DUP_COUNTRY` si choca — chequeo a nivel
aplicación, no constraint de DB (ver nota abajo). Los tres `<select>` (wizard, alta admin,
lista de espera) deshabilitan con "(ya inscripto)" los países que ya están tomados, para
no hacer elegir algo que después va a rechazar.

`Team.shortName` (código ISO, ej. "ARG") pasa a ser **automático** — nunca se tipea,
sale de `countryCode()` al crear o editar el equipo. Se sacó `Team.clubTag` del todo
(migración `world_cup_teams_are_countries`, `DROP COLUMN`) y los campos "Nombre corto" /
"Club o barrio" de los 3 formularios (wizard, alta admin, editor admin) — ya no tienen
sentido con equipos = países.

Nota sobre la carrera de inscripción simultánea: el chequeo de "país ya tomado" es
best-effort a nivel aplicación (mismo criterio que ya usaba el cupo del torneo), no un
`@@unique` real en la base — agregar esa constraint pedía un índice único parcial (para
liberar el país si el equipo se cancela) y esto no es Postgres estándar en Prisma sin
SQL a mano. Para el volumen de este torneo no hace falta más que esto.

Seña / pago parcial + datos de jugador (fiesta, dieta, edad) + CSV (2026-10-14):

- **Seña para reservar el cupo.** `RegistrationStatus.DEPOSIT_PAID` (nuevo, migración
  `deposit_payment_dietary_party`): un equipo puede pagar menos que el total y reservar
  su lugar sin confirmarse todavía. `lib/services/payment.ts` → `confirmManualPayment`
  ahora acepta `opts.amount` (centavos); si es `undefined` cobra el saldo completo (mismo
  comportamiento de siempre), si es menor al saldo crea el `Payment` APPROVED por ese
  monto, pasa el equipo a `DEPOSIT_PAID` (`paymentStatus: PENDING`) y encola
  `PAYMENT_APPROVED` con `payload.kind: "deposit"` (email distinto, "seña recibida").
  Cuando la suma de pagos aprobados llega al total, confirma igual que antes (guarda de
  cupo / sobrecupo incluida). Nueva función `getAmountPaid()` (suma de `Payment` APPROVED
  de una inscripción) — el saldo SIEMPRE se deriva de ahí, nunca de un campo cacheado.
  `DEPOSIT_PAID` cuenta como cupo ocupado (`OCCUPYING_STATUSES`). UI: `/admin/pagos`
  (tarjeta "Señas sin completar" + columnas Pagado/Falta en la tabla de pendientes, con
  input de monto para cargar una seña o el saldo completo) y `/admin/equipos/[id]`
  (mismo input de monto en el botón de confirmar pago). `/mi-equipo` e
  `/inscripcion/pago/[id]` muestran "ya pagaste X / falta Y" cuando hay una seña.
- **Restricción alimenticia, fiesta post torneo y edad por jugador.** `Player` suma
  `dietaryRestriction` (texto libre, opcional) y `attendsParty` (bool, default `true`).
  Se cargan en los 3 lugares donde se agrega/edita un jugador (wizard público, alta admin,
  portal del equipo). La edad se calcula siempre con `ageOn()` (ya existía en
  `lib/tournament/roster.ts`, usado por la validación de edad mínima) contra
  `tournament.startDate` — no se guarda, se muestra calculada en `/admin/equipos/[id]`,
  `/mi-equipo` y el CSV de jugadores.
- **CSV.** `/api/admin/export/players` suma columnas `edad`, `restriccion_alimenticia`,
  `va_a_la_fiesta`. `/api/admin/export/teams` suma `pagado_ars` / `falta_ars` (misma suma
  de pagos aprobados que usa `/admin/pagos`).

Avisos a la organización por email (2026-10-14): `lib/services/admin-alerts.ts` →
`notifyAdmin(tx, { title, lines, teamId?, teamName? })` encola un `Notification` tipo
`ADMIN_ALERT` (nuevo) a `ADMIN_NOTIFICATION_EMAILS` (env, coma-separado; default
`aftersevenmixto@gmail.com` si no está seteada) — reutiliza la misma cola/cron/plantilla
que ya usan los avisos a los equipos (`Notification.recipientEmail`, campo nuevo, se
resuelve antes que `recipientUser`/`recipientTeamId` en `dispatchQueuedNotifications`).
Se llama desde dentro de la misma transacción en cada mutación de equipos, pagos e
inscripciones: `registration.create`, las tres ramas de `confirmManualPayment`
(confirmación completa, seña, sobrecupo) y las de `applyMpPayment` (aprobado, monto
observado, sobrecupo, rechazado, devuelto), `joinWaitlist`, `promoteWaitlistEntry`,
`autoPromoteWaitlist` (expiración), y en `admin-teams.ts`: alta/edición/baja de equipo,
alta/edición/baja de jugador (esta última también cubre la autoedición del responsable
desde `/mi-equipo`, vía `updatePlayer` compartido). Para eventos que se pueden repetir
con el mismo contenido (editar equipo, editar jugador) el `dedupeKey` usa
`crypto.randomUUID()` en vez de datos del evento, para no pisar un aviso real con el
de `enqueueNotification`'s dedupe-by-key. Deliberadamente fuera de alcance: cambios de
estructura del torneo (grupos, copas, resultados, config) — el pedido fue específicamente
equipos/pagos/inscripciones.

Pausa de riego + nivel de hockey + reprogramar horarios + export .xlsx (2026-10-16,
migración `water_break_and_hockey_level`):

- **Pausa de riego entre partidos.** `TournamentConfig.waterBreakEveryMatches` /
  `waterBreakMinutes` (defaults 4 y 7) — 0 en cualquiera de los dos desactiva la pausa.
  El motor trabaja en "tandas" (`lib/tournament/scheduler.ts`): todas las canchas juegan
  en simultáneo por tanda, así que "cada N partidos por cancha" ≈ "cada N tandas".
  `scheduleMatches` ahora acepta `waterBreak: { everyTandas, minutes }` y `tandasBefore`
  (cuántas tandas ya transcurrieron antes de esta llamada) — necesario porque
  `generateCups` llama a `scheduleMatches` una vez por ronda de llave (octavos, cuartos,
  semis, final), cada vez reseteando el índice local de tanda a 0; sin `tandasBefore` el
  conteo de riego se reiniciaría en cada ronda y casi nunca llegaría a dispararse durante
  copas. `tandasBefore` se pasa como la cantidad de tandas GROUP ya jugadas + las tandas
  de copa ya agendadas en rondas anteriores del mismo `generateCups`, así la pausa sigue
  contando a lo largo de todo el día (grupos → copas) sin reiniciarse. El avance de
  `roundStart` entre llamadas queda **sin** los minutos de pausa (deliberado): el offset
  de pausa se recalcula entero en cada llamada a partir de `tandasBefore`, nunca se
  acumula a mano — mezclar ambos duplicaría la pausa.
- **Nivel de hockey por jugador.** `Player.playsHockey` (bool, default `true`) — select
  "¿Juega hockey?" (Sí/No) en los 3 lugares donde se carga/edita un jugador (wizard
  público, alta admin, portal del equipo vía `updatePlayer` compartido). Pensado para
  armar los grupos por nivel en un torneo social donde no todos los integrantes de un
  equipo tienen experiencia. (Nota: el 2026-10-16 se sacó el campo `isPlayer` que existía
  antes por separado — ver más abajo —, así que ahora `playsHockey` también hace ese
  trabajo: cuenta para la regla de cancha y la edad mínima.) Visible en
  `/admin/equipos/[id]`, `/mi-equipo` y el export de jugadores.
- **Reprogramar horarios en cascada.** `lib/services/schedule.ts` → `rescheduleRound`:
  cambia el `startsAt` de una tanda (`Round`, cualquier fase) y corre el mismo delta sobre
  **todas** las tandas que arrancan después en el torneo — de cualquier fase, porque
  físicamente es el mismo día y las mismas canchas (demorar un partido de grupos corre
  también los horarios de copas, que ya estaban agendados relativos al fin de grupos).
  Avisa `TIME_CHANGED` (tipo de notificación que ya existía en las plantillas pero nunca
  se usaba) a cada equipo con un partido afectado, con el horario de su partido afectado
  más próximo. UI: botón "Reprogramar" en cada tanda de `/admin/torneo/resultados` (no se
  agregó todavía a `/admin/torneo/copas`, que no agrupa por tanda visualmente — queda
  pendiente si hace falta editar ahí directamente). Auditado como `round.reschedule`.
- **Export en .xlsx.** `/api/admin/export/{teams,players}` ahora devuelven `.xlsx` (antes
  `.csv`) vía `lib/xlsx.ts` (`exceljs`): encabezado con fondo verde de marca, ancho de
  columna automático, fila de encabezado congelada y autofiltro. `lib/csv.ts` se borró
  (sin otros usos). Jugadores suma la columna "Nivel hockey".

Se sacó `Player.isPlayer`, `playsHockey` pasa a cubrir también su rol (2026-10-16,
migración `remove_is_player_merge_into_plays_hockey`): había dos campos de jugador
pisándose conceptualmente ("Juega" = participa de los partidos vs. "¿Juega hockey?" =
nivel para armar grupos) — a pedido de Joaco se unificaron en uno solo. `playsHockey`
ahora hace todo lo que hacía `isPlayer`: cuenta para la regla de cancha (7 en cancha,
máx. 3 hombres) y para la edad mínima en `lib/tournament/roster.ts`
(`RosterPlayerInput.isPlayer` → `.playsHockey`), y para contar "jugadores reales" por
equipo en `lib/services/groups.ts` (sorteo de grupos) y en el export de equipos. Se
borró el checkbox "Juega" / badge "Juega"-"No juega" de los 3 formularios de jugador y
de las tablas de `/admin/equipos/[id]` y `/mi-equipo` — queda un solo control/badge
("¿Juega hockey?" / "Jugador"-"No jugador"). El export de jugadores (`.xlsx`) muestra
ese campo como "Jugador"/"No jugador" en la columna "Jugador" (antes eran dos columnas,
"Juega" y "Nivel hockey").

Prioridad de cancha en copas + mostrar cancha en resultados de copa + simplificar el
paso "en juego" (2026-10-16): `lib/services/cups.ts` → `generateCups` ahora ordena los
partidos de cada ronda de copa por tier antes de agendarlos (Oro primero, luego Plata,
Bronce, Madera), porque el armado de tandas llena las canchas en orden 1, 2, 3… — así
las canchas 1-3 (las "mejores", a pedido de Joaco) le tocan primero a las copas de mayor
categoría en cada ronda, incluida la final (con 4 copas y 3 canchas "buenas", Madera es
la que queda con la cuarta). `findMany` con `id: { in: [...] }` no respeta el orden del
array de ids — el reordenamiento se hace a mano con un mapa `cupId → tier` construido al
crear las copas. `/admin/torneo/copas` (`CupResultRow`) ahora muestra la cancha de cada
partido (mismo formato "C1" que ya usaba `/admin/torneo/resultados`) — antes solo se veía
en el bracket público. Test: `tests/integration/cups.test.ts` ("prioriza las canchas 1,
2 y 3…") fija el comportamiento con un fixture de 4 copas × 4 canchas.

Se sacó el botón "Marcar 'en juego'" de `/admin/torneo` (paso 4): no hacía nada más que
cambiar una etiqueta de estado, y `setGroupMatchResult` ya pasa el torneo a
`GROUPS_IN_PROGRESS` solo con el primer resultado cargado (ver `lib/services/results.ts`)
— el botón era 100% redundante y la palabra "en juego" generaba dudas sobre si eso era
lo que habilitaba pasar a copas. Se reemplazó por un link directo a cargar resultados.
El paso 5 ("Generar copas y llaves" → ahora "Pasar a la fase de copas") ya bloqueaba
correctamente generar copas si falta algún resultado de grupos (`generateCups` tira
`GROUPS_NOT_FINISHED` si hay partidos pendientes — esto ya existía, no es nuevo); se
mejoró el mensaje para que diga cuántos resultados faltan en vez de un texto genérico.

Nombre completo del país en toda la web, sin abreviar (2026-10-17): a pedido de Joaco, se
sacó todo uso de `Team.shortName` (código ISO) como texto mostrado — quedaba en varios
lugares como abreviación tipo "ARG" al lado o en vez del nombre del país. Afectaba:
`components/standings-table.tsx` (tabla de posiciones), `lib/tournament/bracket-view.ts`
(nombres en las llaves de copa — público y admin), `lib/tournament/team-view.ts` (nombre
del rival en "Mis partidos" de `/mi-equipo`), `/mi-equipo` (subtítulo bajo el nombre del
equipo) y `/admin/equipos` (listado). Se sacó `teamShortName` de `GroupStandingRow`
(`groups-view.ts`) porque ya no lo usa nadie. El campo `Team.shortName` en la base **no
se tocó** — sigue derivándose solo del `countryCode()` al crear/editar un equipo — y
el CSV/XLSX de equipos sigue teniendo la columna "Código" (criterio: eso es un dato de
exportación/planilla, no "la web"; si Joaco también lo quiere sacar de ahí, avisar).

Página pública de plantel por equipo, con bandera (2026-10-24): a pedido de Joaco, una
vez publicado el fixture cualquier visitante puede clickear un equipo (en los grupos, el
fixture de horarios, las llaves y el podio de `/torneo`) y ver su plantel — solo nombre y
apellido, sin DNI/email/teléfono. Ruta nueva `app/(public)/equipos/[id]/page.tsx`, datos
vía `getPublicTeamRoster` (`lib/tournament/team-view.ts`) — devuelve `null` (→ 404) si el
equipo no existe o si el torneo todavía no llegó a `GROUPS_PUBLISHED`, para no filtrar
planteles antes de tiempo. La bandera es un emoji derivado del código ISO alfa-3 que ya
guarda `Team.shortName` (`countryFlag()` en `lib/countries.ts`, nueva dependencia
`i18n-iso-countries` solo para el mapeo alfa-3→alfa-2 que pide el emoji). Se agregó el
link `/equipos/{id}` en `standings-table.tsx`, en las tarjetas de partido de `/torneo` y
en `bracket-view.tsx` (partidos de copa + podio — para esto último se sumó `teamId` a
`runnerUpName`/`thirdPlaceNames`, que antes solo tenían el nombre). Reusa el mismo botón
"Inscribirse"/branding — sin librerías de banderas con imágenes, todo con un solo emoji.

Se agregaron 60 equipos random (países + plantel completo, confirmados/pagos) a
**producción** (2026-10-24) a pedido de Joaco, para que el equipo pueda probar el sistema
completo con datos reales de carga. Script `scripts/seed-add-teams.ts` (sin commitear,
dev tool como los otros dos scripts de prueba de la sesión anterior): a diferencia de
`seed-random-64.ts`, este NO vacía el torneo — lee los equipos ya existentes, evita
repetir país y solo agrega. Se usó porque producción ya tenía 3 equipos reales cargados
(Brasil, Argentina, Alemania) que no se podían tocar. Quedó el torneo en 63 equipos,
dejando 1 cupo libre para llegar a 64 con una inscripción real.

Mail por cada cambio de estado + mensaje de WhatsApp al confirmar pago (2026-10-24): a
pedido de Joaco. **Notificaciones**: se agregó `NotificationType.STATUS_CHANGED`
(migración `20261024180901_add_status_changed_notification_type`) para los caminos que
cambiaban `Team.registrationStatus` sin avisarle nunca al responsable — el resto de los
caminos (pago, promoción de lista de espera, rechazo/reembolso) ya encolaban un email
específico (`PAYMENT_APPROVED`, `TEAM_APPROVED`, `WAITLIST_INVITED`, `RESULT_POSTED`) y se
dejaron como estaban, para no mandar dos mails por el mismo evento. Quedaban mudos: el
cambio manual de estado del admin (`changeRegistrationStatus` en
`app/(admin)/admin/equipos/[id]/actions.ts`), el alta manual de un equipo
(`adminCreateTeam`), entrar a la lista de espera por primera vez (`joinWaitlist`) y
volver a la lista de espera por no pagar a tiempo (`autoPromoteWaitlist` → bloque de
expiración, en `lib/services/waitlist.ts`). Los cuatro ahora encolan `STATUS_CHANGED`
dentro de la misma transacción; el render vive en `lib/email/templates.ts`
(`REGISTRATION_STATUS_LABEL` para el texto del estado + dos variantes con `extra.kind`
para lista de espera). **Mensaje de WhatsApp**: `buildNextStepsMessage()`
(`lib/tournament/whatsapp.ts`, función pura, con test unitario) arma un texto fijo —
nombre del equipo, link a `/mi-equipo`, cómo entrar (magic link, mismo mail de la
inscripción) y qué se puede hacer desde el portal — pensado para prevenir las preguntas
básicas repetidas. Se muestra en un `<textarea>` de solo lectura con botón "Copiar"
(`components/copy-textarea.tsx`, reutilizable) en los dos lugares donde se confirma un
pago manual: `/admin/equipos/[id]` (`ConfirmPaymentButton`) y `/admin/pagos`
(`PendingPaymentRow`) — solo en la confirmación completa (`outcome: "CONFIRMED"`), no en
seña ni sobrecupo. `confirmManualPayment` ahora devuelve `teamName` para no hacer una
consulta aparte. Bug encontrado y corregido en el camino: en ambos lugares, el
`router.refresh()` que sigue a la confirmación hacía que el componente dejara de
renderizarse (en la ficha de equipo, porque el padre deja de mostrar el botón una vez
`CONFIRMED`; en `/admin/pagos`, porque la fila sale de la lista de pendientes) — el
mensaje de WhatsApp aparecía un instante y desaparecía solo. Se arregló pasando el
`registrationStatus` al componente y dejándolo decidir internamente si ya se confirmó en
esta sesión (ficha de equipo), y en `/admin/pagos` directamente no se refresca la lista
hasta que el admin toca "Listo, actualizar lista" (para poder copiar el mensaje antes de
que la fila desaparezca).

Optimización mobile de toda la app, con foco en el panel de staff (2026-10-26): a pedido
de Joaco, porque el uso real va a ser mayormente desde el celular. Auditoría previa
(agente de exploración) identificó 4 problemas concretos — se corrigieron los 4:

1. **Nav del panel sin manejo responsive** (`app/(admin)/admin/layout.tsx`): la barra de
   7 links desbordaba en pantallas angostas. Se extrajo a `app/(admin)/admin/admin-nav.tsx`
   (client component): fila horizontal normal desde `md`, menú hamburguesa (botón de 44px,
   SVG inline, sin librería de íconos) debajo de `md` que se cierra solo al navegar; marca
   el link activo en ambos modos.
2. **Touch targets chicos**: `buttonSizes.sm` en `components/ui.tsx` pasó de `h-8` (32px)
   a `h-9` (36px). Más importante: **todos los inputs/selects (`inputBase` en
   `components/ui.tsx`) pasaron de `text-sm` fijo a `text-base sm:text-sm`** — en 14px,
   iOS Safari hace zoom automático al enfocar un campo; en 16px no. Este cambio solo
   (una línea) toca el 100% de los formularios de la app, inscripción pública incluida.
3. **Carga de resultados de grupos y copas** (`result-row.tsx`, `cup-result-row.tsx`,
   las pantallas que más se van a usar desde el celular, courtside): el form de cada
   partido era un único `flex flex-wrap` que amontonaba cancha, equipos, inputs de goles,
   botón walkover y botón guardar en una sola línea que rompía de forma impredecible. Se
   reescribió a 3 líneas fijas (meta → equipos+goles → acciones), inputs de gol de
   `h-8 w-12` a `h-11 w-14` con `text-base` (evita el zoom de iOS), botones de acción con
   más padding. De paso se encontró y sacó el `min-w-[36rem]` de la tabla de copas
   (`torneo/copas/page.tsx`) — forzaba scroll horizontal y con el form ya apilado
   verticalmente estaba de más (en 390px de ancho literalmente cortaba el nombre del
   equipo visitante fuera de la pantalla, sin ningún indicio visual de que había que
   scrollear).
4. **Confirmar pagos en `/admin/pagos`** (segunda pantalla de mayor uso): la fila de
   "pendientes de confirmar" necesitaba scroll horizontal en la tabla para llegar a la
   acción. Se separó en dos variantes que comparten el mismo estado/lógica vía un hook
   (`usePendingPaymentConfirm` en `pending-row.tsx`): `PendingPaymentCard` (tarjeta
   apilada, una sola columna, visible debajo de `md`) y `PendingPaymentRow` (la tabla de
   siempre, visible desde `md`) — ambas montadas siempre, CSS decide cuál se ve, sin JS
   de detección de viewport. La tabla de historial de pagos más abajo en la misma página
   no se tocó (sigue con scroll horizontal intencional, aceptable para un log).

Quedó sin tocar a propósito (ya usaban el patrón de scroll horizontal intencional —
`overflow-x-auto` + `min-w-[Nrem]` — y la auditoría los marcó como aceptables, no rotos):
el listado de `/admin/equipos`, el plantel en `/admin/equipos/[id]`, `/admin/espera`,
`/admin/auditoria` y la tabla de historial de `/admin/pagos`. Si en algún momento se
sienten incómodos desde el celular, el mismo patrón de tarjeta-en-mobile/tabla-en-desktop
usado en pagos se puede repetir ahí.

Fix: nombres largos se salían de la pantalla en la carga de resultados (2026-10-26).
Joaco reportó partidos "fuera de pantalla" en `/admin/torneo/resultados` y
`/admin/torneo/copas` en mobile. Causa real (no era el mismo problema que el
`min-w-[36rem]` sacado el 26/10 por la tarde): con `table-layout: auto` (default de
`<table>`), el algoritmo de ancho de columnas calcula el "min-content" a partir del texto
`white-space: nowrap` de los `<span className="truncate">` — ve que el texto completo sin
cortar "necesita" ese ancho y expande la tabla para dar lugar, **ignorando por completo
el `overflow:hidden` del truncate**. Con nombres cortos esto no se nota (el ancho natural
igual entraba en la pantalla), pero con dos equipos de nombre largo en el mismo partido
(ej. "República Centroafricana" vs "San Vicente y las Granadinas") la tabla se expandía
muy por encima del viewport y, como el wrapper tiene `overflow-hidden`, el texto quedaba
directamente invisible — ni se podía hacer scroll para verlo. Se agregó `table-fixed`
(`table-layout: fixed`) a las dos tablas (`resultados/page.tsx`, `torneo/copas/page.tsx`)
— con layout fijo el ancho de columna no depende del contenido, así que el truncate de
adentro sí se respeta. De paso se blindó el `<select>` de walkover en ambos componentes
(mismo problema en potencia: su ancho también depende de la opción más larga) con
`max-w-[40%] truncate`. Verificado con un partido de prueba renombrado a dos países de
nombre largo — sin el fix desbordaba ~160px fuera de un viewport de 360px; con el fix,
0px de overflow.

Pendiente / próximo: cargar alias/CBU/WhatsApp reales en `/admin/configuracion`,
pulido visual final, más cobertura e2e (pago, admin), pasar a Vercel Pro antes del
evento, **medir cuántos usuarios simultáneos soporta Vercel Hobby + Neon free antes del
evento** (discutido con Joaco: Hobby no tiene SLA de concurrencia documentado — en la
práctica aguanta boom bursts cortos tipo "se abre la inscripción", el cuello de botella
más probable es el pool de conexiones de Neon free, no Vercel; recomendado hacer un load
test liviano contra producción antes de confiar en esto a ciegas). Discutido pero no
implementado: agregar/sacar jugadores desde el portal con recálculo de pago cuando el
plantel supera los 10 incluidos (el precio por jugador extra ya existe en
`calculatePrice`; falta decidir la política de baja/reembolso parcial antes de tocar
código).

Mismo fix de overflow, pero en `/torneo` (pantalla pública), con una variante distinta
(2026-10-26): Joaco pidió aplicar ahí los arreglos de nombres largos del panel de staff,
pero con un criterio distinto a propósito — en el panel la prioridad es cargar resultados
rápido, así que ahí se usa `truncate` (corta con "..."); en la vista pública lo que
importa es que se vea el nombre completo del país (es la razón por la que se sacaron las
abreviaciones ISO el 24/10), así que acá la solución es **achicar la letra y permitir que
envuelva a 2-3 líneas en vez de cortar**. Tocados: `components/standings-table.tsx`
(tabla de posiciones), `app/(public)/torneo/page.tsx` (tarjetas de horarios/resultados),
`components/bracket-view.tsx` (`MatchCard`, `CupPodium`, header de `BracketView`) — todos
pasaron de `truncate` a `min-w-0 flex-1` + texto más chico (`text-xs sm:text-sm` o
`text-[12px]` según el lugar) + `leading-snug`, dejando que el nombre envuelva.

Causa real del desborde, bien distinta en cada lugar (ver con cuidado si se vuelve a
tocar esto):
- **Tabla de posiciones**: mismo bug que en el panel de staff — `table-layout: auto`
  (default de `<table>`) ignora el `overflow:hidden` del truncate y agranda la tabla para
  darle lugar al texto sin cortar. Se agregó `table-fixed` + anchos fijos chicos en las
  columnas numéricas (`w-7`/`w-8`/`w-10`), dejando la columna "Equipo" como la única
  flexible (así el layout fijo le da todo el espacio que sobra).
- **Tarjetas de fixture y bracket**: acá no hay `<table>` — es un bug de flexbox/grid
  distinto: un hijo de `flex`/`grid` tiene `min-width: auto` por default, que lo bloquea
  de achicarse más allá del ancho de su contenido sin cortar — **incluso si el contenido
  tiene `truncate`**. El `min-w-0` que ya se le había puesto a los nombres (sesión de la
  tarde) resolvía la mitad del problema; la otra mitad era que la tarjeta de cada copa
  (`BracketView`, hija directa del grid `xl:grid-cols-2` en `/torneo`) tampoco tenía
  `min-w-0` — así que el grid entero crecía a lo ancho de la copa con más rondas (hasta
  810px en vez de los 360px de un celular) en vez de respetar el viewport y dejar que el
  scroll horizontal *interno* (el de las rondas, que sigue siendo intencional) hiciera su
  trabajo. Se agregó `min-w-0` a `BracketView`, `CupPodium` y a cada tarjeta de partido en
  `/torneo`. Moraleja para la próxima vez que algo se salga de pantalla: revisar primero
  si el contenedor directo (no solo el texto) tiene `min-w-0` — sin eso, ni `truncate` ni
  `table-fixed` alcanzan.

Fechas DD/MM/YYYY y horas 24hs en toda la app (2026-10-27): a pedido de Joaco. Causa:
`Date.toLocaleTimeString("es-AR", {...})` sin `hour12: false` cae en 12hs igual — y
`Date.toLocaleString("es-AR")` sin ninguna opción es peor todavía, muestra la hora en
12hs **sin aclarar a. m./p. m.** (ej. "23:59" salía como "11:59:00", ambiguo). La fecha
sola (`toLocaleDateString`) ya salía bien en DD/MM/YYYY por default con "es-AR", así que
ese formato no cambió — el problema real era solo la hora. Se centralizó todo en
`lib/datetime.ts` (`formatFecha`, `formatHora`, `formatFechaHora`, con tests en
`tests/unit/datetime.test.ts`) y se reemplazaron los ~20 usos sueltos de
`toLocaleDateString`/`toLocaleTimeString`/`toLocaleString` en `app/`, `lib/` y
`components/` (fechas de alta, cotización, pagos, auditoría, vencimientos de lista de
espera, horarios de partidos en todas las vistas — admin, `/mi-equipo`, `/torneo`,
export de equipos .xlsx, emails). Único cambio no mecánico: la fecha de cambio de precio
en la landing (`app/(public)/page.tsx`) pasó de prosa ("24 de octubre") a "24/10/2026",
por el pedido explícito de "todas las fechas".

Faltaban los `<input type="datetime-local">` de `/admin/configuracion` (2026-10-27):
Joaco reportó que seguían en otro formato. Son los únicos inputs nativos de fecha/hora
de la app (inicio/fin de torneo, cambio de precio, apertura/cierre de inscripción,
cierre de edición de plantel — 7 campos en `config-form.tsx` — más el de "Reprogramar"
horario de partido en `/admin/torneo/resultados`). El formato que muestra un
`datetime-local` lo decide el navegador/SO, no nuestro código — no hay forma de forzarlo
a DD/MM/YYYY 24hs vía CSS/JS (por eso en el screenshot de prueba salía en inglés, 12hs,
con puntos en vez de barras: el entorno de test no tiene locale es-AR, e incluso con
es-AR el navegador real de cada staff puede estar en otro idioma). Solución: se agregó
una leyenda de solo lectura debajo de cada campo (`DateTimeField` en `config-form.tsx`,
y la misma idea inline en `reschedule-round.tsx`) que muestra el valor elegido con
`formatFechaHora` — siempre DD/MM/YYYY HH:MM sin importar el idioma/configuración del
navegador. El picker nativo se mantiene (conviene para elegir fecha/hora cómodo), la
leyenda es la que garantiza el formato pedido.

`/torneo` más corta, con pestañas en vez de scroll infinito (2026-10-27): a pedido de
Joaco. Se sacaron las 3 cajas de arriba (equipos confirmados / cupos disponibles / lista
de espera) — quedó solo el título y el badge de fase. Las secciones Copas / Posiciones /
Resultados, que antes eran un `<section>` tras otro (había que scrollear mucho para
llegar a los resultados de los partidos), pasaron a pestañas con el nuevo componente
`components/torneo-tabs.tsx` (`TorneoTabs`, cliente, `useState` + `hidden` — no
desmonta el contenido al cambiar de pestaña, así no hay refetch ni parpadeo). La
pestaña por default depende de la fase del torneo (`defaultTab` en
`app/(public)/torneo/page.tsx`): `GROUPS_IN_PROGRESS` → arranca en Resultados (es lo
que más se mira en vivo durante la fase de grupos); con copas publicadas/en juego o
torneo finalizado → arranca en Copas; si no, Posiciones. El podio de "Resultados
finales" (torneo FINISHED) se mantuvo fuera de las pestañas, siempre visible arriba.

Logo oficial del torneo (2026-10-28): Joaco pasó el logo definitivo (copa dorada con
trébol + banda "SEVEN MIXTO HURLING", `logo_Seven.jpeg` en la raíz del repo, sin
trackear — es un posteo cuadrado de Instagram con fondo de colores, no un asset
aislado). Se recortó el trofeo con segmentación por IA (rembg/isnet) y una limpieza
adicional a mano (filtro de color para sacar restos grises del fondo sin agujerear
las sombras oscuras de la textura dorada, quedarse con el componente conexo más
grande, recorte final de una sombra translúcida que quedaba bajo la base) hasta un
PNG con fondo transparente, optimizado a ~120KB: `public/logo-seven.png`. `Crest` en
`components/ui.tsx` pasó de ser un SVG dibujado a mano (trofeo + laureles, con
`currentColor`) a renderizar esa imagen. Como el trofeo no es cuadrado, se ajustaron
los tamaños en los 3 lugares donde se usa (`components/site-chrome.tsx` header y
footer, `app/(public)/page.tsx` hero) para fijar el alto y dejar el ancho automático
en vez de forzar un box cuadrado. Pendiente resuelto de `docs/arquitectura.html` /
este archivo: ya no falta el logo oficial, solo sigue pendiente la mascota (zorro).

Envío inmediato de emails + crons espaciados (2026-10-29): Neon avisó 80% del cupo free
(80,4 de 100 CU-hora/mes). Causa: el ping de cron-job.org a `/api/cron/notifications`
cada 5 min coincide con el auto-suspend de Neon free (5 min de inactividad, no se puede
cambiar) → la base nunca se dormía (~6 CU-h/día a 0,25 CU, 24/7 desde el 14/10). Al
llegar a 100 Neon suspende la base hasta el próximo período y se cae toda la app.
Cambio de código: `enqueueNotification` (`lib/services/notification.ts`) ahora llama a
`dispatchNotificationsSoon()` (`lib/services/notification-dispatch.ts`), que agenda
`dispatchQueuedNotifications` con `after()` de `next/server` — el email sale apenas se
responde el request, sin esperar al cron (antes salían SOLO por el cron). Fuera de un
request (tests, scripts, seed) `after` tira y se ignora: queda para el cron. Una sola
corrida por instancia (si encolan más mientras corre, repite; también repite mientras
el lote venga lleno). Para que cron + requests en paralelo no manden un email dos
veces, cada fila se reclama con `updateMany` condicional QUEUED → SENT antes de enviar
(`sentAt` se completa recién al enviar; SENT con `sentAt` null = reclamada y el envío
no terminó). Sin cambio de schema. Test nuevo:
`tests/integration/notification-dispatch.test.ts` (sin el reclamo, el test de
concurrencia manda 10 emails para 5 notificaciones). Suite completa: 184 verdes.
Pendiente manual en cron-job.org: `notifications` y `waitlist` cada 1 hora **en el
mismo minuto** (comparten una sola despertada de la base, ~6 min/h ≈ 18 CU-h/mes),
`reconcile-payments` se puede desactivar (con MP apagado no toca la base). El día del
evento volver `notifications` a cada 5–15 min (avisa partidos que arrancan en 20–45
min, cada 15 alcanza).

Limpieza de la base antes de abrir inscripciones de verdad (2026-10-31): Joaco avisó
que el martes abren inscripciones reales y pidió limpiar toda la base productiva (que
tenía datos de prueba — llegó a "Copas en juego") y correr el E2E completo antes de
eso. Se armó `scripts/clean-pre-launch.ts`: borra equipos, jugadores, inscripciones,
pagos, grupos, copas, llaves, partidos, notificaciones, auditoría, webhooks de MP y
usuarios TEAM_MANAGER (con sus sesiones) — **conserva** el `Tournament`, su
`TournamentConfig` (fechas/precios/alias-CBU reales que ya se cargaron a mano en
`/admin/configuracion`), las 6 canchas y los usuarios ADMIN de staff; deja el torneo
en `REGISTRATION_OPEN`. Corre dentro de una transacción, por default en dry-run (solo
cuenta filas), y solo borra con `--execute` + `CONFIRM=yes`. Se probó primero contra
la base de dev (64 equipos/828 jugadores de prueba borrados sin error, segunda corrida
en cero) — confirmado el orden de borrado contra las FK sin `onDelete: Cascade` del
schema (`Match`/`BracketMatch`/`MatchSlot` antes que `Team`/`Group`/`Cup`/`Round`).

El bloqueo de "Credential Materialization" de Claude Code en modo auto impide traer la
connection string de Neon o tocar la DB de prod desde acá (igual que pasó con la
migración de `STATUS_CHANGED`), así que lo corrió Joaco a mano con la
`DATABASE_URL` del pooler de producción. En la primera corrida con `--execute` la
transacción (17 deletes secuenciales) superó el timeout default de Prisma de 5000ms
contra la latencia real de Neon — se arregló pasando `{ timeout: 60_000, maxWait:
10_000 }` como segunda opción de `db.$transaction`. Se confirmó que no hubo borrado
parcial (un dry-run posterior mostró los mismos números) antes de reintentar.
**Ejecutado contra producción (2026-10-31): base limpia, torneo en
`REGISTRATION_OPEN`, config/canchas/admins intactos.**

De paso, correr el E2E completo encontró 2 tests de `tests/e2e/public.spec.ts`
desactualizados (no relacionados a la limpieza, texto viejo de antes de cambios ya
hechos): el de `/torneo` todavía esperaba "equipos confirmados" (se sacó esa sección
al convertir la página a pestañas) y el del wizard todavía llenaba un campo de texto
"Nombre del equipo" y esperaba "entre 7 y 20 jugadores" (desde que el torneo es
formato mundial se elige un país de un `<select>`, y el texto del plantel pasó a
"entre 7 y 20 personas" para aclarar que cuenta gente que no juega al hockey). Quedó
arreglado. Suite completa verde: 184 unit/integration + 5 e2e.

Hora y cancha más grandes en los partidos (2026-11-02): Joaco pidió agrandar la hora y
la cancha de cada partido en toda la app para que se distingan mejor de un vistazo.
Se subió tamaño y peso (bold) y se separó del resto del texto con color: hora en
naranja (`text-pop-soft`), cancha en crema (`text-paper`/`text-ink-soft`), dejando el
label de grupo/ronda chico y tenue al lado. Tocado en las 4 zonas donde más se busca
este dato: `/torneo` público (pestañas Resultados y Copas), `/admin/torneo/resultados`,
`/admin/torneo/copas` y `/mi-equipo` ("Mis partidos"). En `components/bracket-view.tsx`
(cuadro de copas, se usa en ambos lados) se mantuvo la abreviación "Cancha X" → "CX"
porque la tarjeta es angosta (176px); en el resto se sacó la abreviación porque ya hay
espacio de sobra y se lee mejor completo. Sin cambios de lógica ni de datos. Probado
con capturas en mobile (390px) contra datos de prueba (64 equipos) en las 4 zonas, y
dev quedó restaurado a la base limpia después. Suite completa sigue verde (184 tests).

Opción de seña en el momento de pagar (2026-11-02): Joaco pidió que, al llegar a
`/inscripcion/pago/[id]`, el equipo pueda elegir entre pagar el total o pagar una seña
para reservar el lugar — sin que la seña sea un monto fijo (ni porcentaje ni valor
predefinido). El backend ya soportaba pagos parciales desde antes
(`confirmManualPayment` con `opts.amount`, estado `DEPOSIT_PAID`): el admin confirma a
mano cualquier monto ≤ lo que falta según el comprobante de WhatsApp. Lo que faltaba
era que el equipo supiera que esa opción existe al momento de transferir. Se agregó
`app/(public)/inscripcion/pago/[id]/payment-mode.tsx` (client component): un toggle
"Pagar el total" / "Pagar una seña" que solo se muestra cuando todavía no se pagó nada
(`amountPaid === 0`) — si ya hay una seña cargada, se salta directo al mensaje de
"falta pagar X" de siempre, sin volver a preguntar. En modo seña se explica que pueden
transferir lo que puedan (menos que el total) y hay un campo opcional para que tipeen
cuánto van a mandar; ese valor no se guarda ni se valida en ningún lado — solo
precarga el monto en el mensaje de WhatsApp (`buildWhatsAppLink`) para que el admin lo
tenga de referencia al revisar el comprobante real. Sin cambios de schema ni de
`lib/services/payment.ts`. Probado en dev con un equipo sin pagos (ve el toggle, el
link de WhatsApp arma bien el monto tipeado) y otro con seña ya cargada (ve
directamente "Falta pagar", sin toggle). Suite completa verde: 184 tests. **Enviado a
producción (2026-11-02).**

Contacto (Instagram) en el footer + sección de sponsors en el home (2026-11-02): dos
pedidos de Joaco, enviados juntos.

- **Contacto.** `TournamentConfig.socialLinks` ya traía el link de Instagram cargado
  desde el seed (`{ instagram: "https://www.instagram.com/sevenmixtohurling/" }"`) pero
  no se mostraba en ningún lado del sitio público. `SiteFooter` (`components/site-chrome.tsx`)
  pasó a `async` y agrega un bloque "Contacto" con el handle (`lib/instagram.ts` →
  `instagramHandle(url)`, función pura con test, extrae `@sevenmixtohurling` de la URL)
  linkeando al Instagram real. Sin cambios de schema — el dato ya existía, solo faltaba
  renderizarlo.
- **Sponsors.** Sección nueva "Nos acompañan" en el home (`app/(public)/page.tsx`),
  entre "La inscripción, paso a paso" y "Preguntas frecuentes": grid de tarjetas color
  crema (`bg-paper`, para que los logos con fondo blanco/opaco se integren prolijo
  sobre el verde) con el logo de cada sponsor, 4 columnas en desktop y 2 en mobile.
  Lista hardcodeada en `SPONSORS` (nombre + archivo) — no hay campo en
  `TournamentConfig` para esto, no hizo falta porque son pocos y fijos para esta
  edición. Los archivos de los sponsors (Ayerdi Aguas, Gallus, Mahoo, Oggi Farma) están
  en `public/sponsors/` (nombres normalizados a kebab-case, sin trackear antes porque
  Joaco los dejó directo en la carpeta). Si se suma/saca un sponsor en el futuro, hay
  que tocar el array `SPONSORS` y la carpeta a mano.

Probado en dev con capturas en desktop y mobile. Suite completa verde: 188 tests
(184 + 4 nuevos de `instagram.test.ts`). **Enviado a producción (2026-11-02).**

Simplificar el cartel de reglas del plantel en la inscripción (2026-11-02): Joaco pidió
sacar del cartel informativo del paso "Jugadores" (`app/(public)/inscripcion/wizard.tsx`)
la explicación de la regla de cancha (7 en cancha, máx. 3 hombres) y la mención de
tildar/destildar "Juega" — ese texto había quedado desactualizado desde que el campo se
unificó en "¿Juega hockey?" (ver entrada del 2026-10-16). Ahora el cartel dice solo
cantidad de personas permitidas y edad mínima: "Plantel: entre {min} y {max} personas.
Edad mínima: {N} años." — ambos valores siguen saliendo de `TournamentConfig`
(`minPlayers`/`maxPlayers`/`minPlayerAge`), nada hardcodeado. Sin cambios de validación
ni de datos. Probado en dev navegando el wizard hasta el paso de jugadores. Suite
completa verde: 188 tests. **Enviado a producción (2026-11-02).**

Fecha de corte de precio temprano 15/11 → 20/11 en el home (2026-11-02): Joaco cambió a
mano uno de los tres "15/11" hardcodeados en `app/(public)/page.tsx` (el de la tarjeta
de precio temprano) a "20/11"; se sincronizaron los otros dos que quedaron
desactualizados (el badge "Hasta el .../Post ..." y la tarjeta de precio tardío) para
que los tres digan lo mismo. **Importante:** estos tres textos están hardcodeados en el
JSX — no salen de `TournamentConfig.priceChangeAt` (ese valor solo alimenta el párrafo
de abajo, `priceChangeLabel`, y el cálculo real del precio en `calculatePrice`). En dev
`priceChangeAt` seguía en 15/11/2026 al momento de este cambio — **Joaco tiene que
actualizar la fecha real en `/admin/configuración` de producción al 20/11** para que lo
que dice la home coincida con lo que el sistema cobra de verdad; si no, un equipo que se
inscriba el 16, 17, 18 o 19/11 va a ver "hasta el 20/11" pero igual se le va a cobrar el
precio tardío. No se tocó código para esto — queda pendiente de que Joaco lo cambie a
mano en el panel.

Seña mínima del 50% en la página pública de pago (2026-11-02): Joaco pidió que, al
elegir "Pagar una seña" en `/inscripcion/pago/[id]`, el monto ya no pueda ser
cualquier valor — tiene que ser al menos el 50% del total. Cambio acotado a
`payment-mode.tsx` (client component, el input sigue siendo solo informativo: arma el
mensaje de WhatsApp, no se guarda ni se valida en el backend — decisión explícita de
Joaco al preguntarle el alcance, para no tocar `confirmManualPayment`, que el admin
sigue usando para confirmar cualquier monto real recibido, sin piso). `senaMinPesos =
Math.ceil(totalPesos * 0.5)`; el texto explicativo ahora dice "Transferí al menos el
50% (${monto}) para reservar tu lugar" en vez de "transferí lo que puedas"; el input
tiene `min={senaMinPesos}` y, si tipean menos, aparece un error en rojo debajo ("El
mínimo para reservar el lugar es $X (50%)"). A pedido de Joaco en un segundo pase, si el
monto tipeado está por debajo del mínimo el botón "Enviar comprobante por WhatsApp"
queda **deshabilitado** (`<Button disabled>` en vez de `ButtonLink`, con un texto en
rojo debajo explicando cuánto falta) — así el gate es real, no solo un aviso. Si el
campo queda vacío (no es obligatorio tipear nada) el botón sigue habilitado igual que
antes, el mensaje de WhatsApp dice "seña a confirmar" sin monto. Probado en dev con
capturas: input vacío, monto por debajo del 50% (botón deshabilitado + aviso) y monto
válido (botón habilitado de nuevo). Suite completa verde: 188 tests.

Anular un pago manual mal cargado (2026-11-02): Joaco le puso mal el monto a la seña de
un equipo y preguntó si se podía corregir — no estaba contemplado: no había forma de
borrar/editar un pago manual ya confirmado, y volver a confirmar con otro monto lo
*sumaba* arriba del mal cargado en vez de reemplazarlo. Se agregó
`voidManualPayment(paymentId, ctx)` en `lib/services/payment.ts`: no borra el
`Payment` — lo pasa a `CANCELLED` (`PaymentStatus` ya tenía ese valor, no hizo falta
migración) para no perder el historial/auditoría — y recalcula `Registration`/`Team` a
`PENDING_PAYMENT` (si no queda ningún pago aprobado) o `DEPOSIT_PAID` (si queda algo
por debajo del total — nunca puede volver a quedar `CONFIRMED`, porque anular siempre
resta). Acotado a propósito: solo pagos `MANUAL_TRANSFER` (los de Mercado Pago se
reconcilian por webhook, no se tocan acá — `PaymentError NOT_VOIDABLE`) y no sobre
inscripciones `WAITLISTED`/`CANCELLED` (casos raros que quedan para resolver a mano).
**Se puede anular cualquier pago aprobado, no solo el más reciente** — a pedido
explícito de Joaco en un segundo pase (la primera versión solo dejaba anular el último,
`PaymentError NOT_LATEST`; se sacó esa restricción porque el recálculo ya sumaba
correctamente el resto de los pagos aprobados sin importar el orden, así que no hacía
falta la limitación). Después de anular, el admin vuelve a confirmar con el monto
correcto usando el flujo de siempre (`confirmManualPayment`). UI: botón "Anular"
(`VoidPaymentButton` en `team-editor.tsx`) al lado de cada pago `APPROVED
MANUAL_TRANSFER` en la lista de pagos de `/admin/equipos/[id]` — con `confirm()` antes
de anular y un `alert()` con el resultado; los pagos anulados quedan tachados en la
lista en vez de desaparecer. No se tocó `/admin/pagos` (la corrección es por equipo,
desde la ficha). Sin cambios de schema. Probado en dev con Playwright end-to-end: cargar
una seña con monto mal ($50.000 en vez de $150.000 sobre un total de $275.000) → anular
→ verificar que vuelve a "Pendiente de pago" con el pago tachado → cargar el monto
correcto → verificar "Seña pagada" con $150.000 pagados y $125.000 pendientes. 5 tests
de integración en `tests/integration/manual-payment.test.ts` (anular seña, anular
confirmación completa, anular dejando una seña previa visible, anular un pago viejo
aunque haya otro encima, bloquear anular un pago de Mercado Pago). Suite completa
verde: 193 tests.

Se sacó Irlanda de la lista de países (2026-11-03): Joaco la borró a mano de
`lib/countries.ts` (`RAW_COUNTRIES`). Quedan 194 países en vez de 195. Confirmado con
Joaco que ningún equipo se había inscripto todavía como Irlanda, así que no hay
impacto en datos existentes — si lo hubiera habido, el `<select>` de país (wizard,
alta/edición admin) ya no mostraría esa opción y la validación (`isCountryName`) la
rechazaría al reintentar guardar ese equipo. Sin más referencias a "Irlanda" en el
resto del código. Typecheck limpio, 103 tests unitarios verdes (no se pudo correr la
suite de integración en esta sesión porque Postgres local/Docker estaba apagado — no
hacía falta, este cambio no toca ningún servicio ni la DB).

Lista de equipos confirmados, con plantel visible, en el home y en /torneo
(2026-11-03): antes de que se publique el fixture no había forma de ver quién ya
estaba anotado. Se agregó `getConfirmedTeams(tournamentId)` en
`lib/tournament/team-view.ts` (equipos con `registrationStatus` en
`CONFIRMED_STATUSES` — el mismo criterio que ya usa el contador "X/64 confirmados" —
devuelve `{id, name, flag}` vía `countryFlag()`). Se amplió `getPublicTeamRoster()`
(hasta ahora solo visible con el fixture publicado, para que los rivales se vean
entre sí) para que también muestre el plantel de un equipo puntual si *ese equipo*
ya está confirmado, aunque el torneo global siga en inscripción — sigue sin exponer
DNI/email/teléfono, solo nombre y apellido, igual que siempre. En el home
(`app/(public)/page.tsx`) se agregaron, debajo del contador de equipos confirmados,
pills de bandera + nombre por cada equipo, linkeando a `/equipos/[id]` (la misma
página pública que ya usaba el fixture). En `/torneo` (`app/(public)/torneo/page.tsx`)
se agregó la misma lista bajo el cartel "El fixture todavía no está publicado" — una
vez que se publican los grupos, esa sección desaparece porque los equipos ya aparecen
en posiciones/resultados. Sin cambios de schema ni de servicios de escritura. Probado
en dev con equipos de prueba creados y borrados a mano en la DB local (no afectó datos
reales). Typecheck limpio, suite completa verde: 193 tests.

Recotizar al agregar/sacar jugadores extra + botón para que el staff edite
jugadores (2026-11-04): Joaco encontró un bug — "Jugadores cotizados" y
"Plantel (N)" podían mostrar números distintos en `/admin/equipos/[id]`,
porque `adminAddPlayer`/`adminRemovePlayer` nunca tocaban
`Registration.totalAmount`/`playerCountQuoted`: agregar un jugador extra
(>10) no sumaba `extraPlayerPrice` a lo que el equipo debía. Se agregó
`requoteRegistrationForPlayerCount(tx, teamId, ctx)` en
`lib/services/registration.ts`, llamada desde `adminAddPlayer`/
`adminRemovePlayer` (`lib/services/admin-teams.ts`) dentro de la misma
transacción: recalcula `totalAmount`/`playerCountQuoted` según el plantel
real. Si la inscripción ya tenía tarifa asignada (`quotedAt` seteado), la
deja **congelada** — para eso se extrajo `quoteForTier(config, tier,
playerCount)` en `lib/tournament/pricing.ts` (misma fórmula de
`calculatePrice`, pero con la tarifa fija en vez de resuelta por fecha), así
agregar/sacar un jugador no mueve a un equipo de EARLY a LATE por casualidad
de la fecha en que se edita el plantel; si nunca se había cotizado (equipo
cargado a mano por el admin sin pasar por el wizard), cotiza por primera vez
con la tarifa vigente hoy. Si el total cambia y el equipo ya estaba pagando
(`CONFIRMED`/`PAYMENT_APPROVED`/`DEPOSIT_PAID`) **y tiene algún pago
aprobado de verdad**, recalcula también el estado contra lo ya aprobado:
agregar jugadores puede devolver un equipo confirmado a "Seña pagada" (con
el saldo nuevo visible y el botón "Confirmar pago" reapareciendo); sacar
jugadores puede volver a confirmarlo si la seña ya alcanza. Si no hay ningún
pago aprobado detrás (equipo cargado a mano como cortesía, `CONFIRMED` sin
transferencia real) no le toca el estado — solo lo deja cotizado de verdad,
para no deshacer ese tipo de alta manual. Además se agregó un botón
"Editar" por jugador en `/admin/equipos/[id]`
(`app/(admin)/admin/equipos/[id]/player-row.tsx`, nuevo — mismo patrón que
`PlayerRow` del portal `/mi-equipo`) que abre un formulario inline y llama a
`updatePlayer` (ya existía, lo usaba el portal del equipo) — corrige
nombre/documento/fecha de nacimiento/etc. sin tocar el precio ni el
`rosterLockAt` (el staff puede arreglar un error en cualquier momento). 5
tests de integración nuevos en `tests/integration/admin.test.ts` (agregar
extra con pago → seña pagada con tarifa congelada; sacar el extra → vuelve a
confirmado; alta manual sin pago no se degrada; editar no toca el precio).
Probado también en el navegador con un equipo de 10 jugadores pagado
$275.000: agregar un 11º → $302.500 total, "Falta $27.500", tarifa EARLY
intacta, pasa a "Seña pagada"; sacarlo vuelve a $275.000 confirmado. Sin
cambios de schema. Typecheck limpio, build de producción OK, suite completa
verde: 197 tests.

Fix: "Recaudado" del resumen no coincidía con "Recaudado" de /admin/pagos
(2026-11-05): Joaco notó que el panel de Resumen (`/admin`) mostraba un
monto distinto al de `/admin/pagos` para supuestamente la misma plata. La
causa: el tile de Resumen sumaba `Registration.totalAmount` de las
inscripciones en estado `CONFIRMED`/`PAYMENT_APPROVED` — es decir, lo que
esos equipos *deben en total*, no lo que efectivamente pagaron — y de paso
ignoraba por completo las señas parciales (`DEPOSIT_PAID`), que si cuentan
como plata ya cobrada en `/admin/pagos`. `/admin/pagos` en cambio siempre
sumó `Payment.amount` de los pagos con `status: APPROVED`, sin importar en
qué estado quedó la inscripción — esa es la cuenta correcta de plata
efectivamente recaudada. Se cambió el tile de Resumen
(`app/(admin)/admin/page.tsx`) para usar la misma agregación
(`db.payment.aggregate` sobre `Payment.amount` aprobado) y se renombró la
etiqueta de "Confirmado (pagos aprobados)" a "Recaudado (pagos aprobados)"
para que quede claro que incluye señas parciales, no solo equipos
confirmados del todo — ahora los dos lugares siempre muestran el mismo
número por construcción. Sin cambios de schema ni de otros cálculos
("Proyectado" y "Falta de señas por reclamar" siguen igual, son conceptos
distintos — plata todavía no cobrada). Probado en dev: con 3 equipos en
`DEPOSIT_PAID` y ningún `CONFIRMED`, el tile viejo mostraba $0 (porque no
sumaba señas) mientras `/admin/pagos` mostraba $400.000 recaudado — después
del fix ambos muestran $400.000. Typecheck limpio, build de producción OK,
suite completa verde: 197 tests (sin tests nuevos — es un query de un campo
de solo lectura en una página, sin lógica de negocio propia para cubrir).

Total proyectado si todos pagan la totalidad, en el resumen (2026-11-05):
Joaco pidió un total al pie de "Ingresos" en `/admin` con lo que se
recaudaría si todos los equipos que hoy ocupan un cupo terminan pagando la
totalidad de su inscripción. Se agregó una fila "Total si todos pagan la
totalidad" (`app/(admin)/admin/page.tsx`) con la suma de
`Registration.totalAmount` de los equipos en `OCCUPYING_STATUSES` (pendientes,
con seña o confirmados — el mismo universo que la tile "Equipos inscriptos";
no incluye lista de espera ni cancelados/rechazados). Antes de este cambio
se corroboró con datos reales de dev que "Proyectado" y "Falta de señas por
reclamar" ya eran correctos (coinciden con `/admin/pagos` equipo por
equipo) — no hizo falta tocarlos. Probado en dev: con 3 equipos en "Seña
pagada" ($275.000 + $275.000 + $302.500), el total nuevo dio $852.500,
que además coincide con Recaudado ($400.000) + Falta de señas ($452.500).
Sin cambios de schema. Typecheck limpio, build de producción OK, suite
completa verde: 197 tests.

Fix: la fecha de cambio de precio en el home no se actualizaba + banner de
últimos cupos (2026-11-20): Joaco cambió `priceChangeAt` desde
`/admin/configuracion` y no vio el cambio reflejado en el home. Causa: en
la tarjeta "Precio de referencia" (`app/(public)/page.tsx`), el badge
("Hasta el 20/11"/"Post 20/11") y las dos etiquetas de las tarjetas de
precio tenían la fecha **escrita a mano** como texto fijo, sin leer
`config.priceChangeAt` — quedó así desde que se sincronizó el texto de
15/11 a 20/11 a mano en una sesión anterior. Solo la letra chica de abajo
("Después del [fecha] rige la tarifa general") era dinámica. Se agregó
`formatFechaCorta(d)` en `lib/datetime.ts` (DD/MM sin año) y se
reemplazaron los tres textos fijos por el valor real de
`config.priceChangeAt`. De paso, al correr los tests se encontraron 8
fallando por un problema no relacionado: varios tests de pagos/inscripción
cotizan con `new Date()` real contra la fecha de corte fija del
`seedTournament()` de los tests (15/11/2026 desde `tests/helpers/db.ts`) —
al pasar el calendario esa fecha, empezaron a resolver tarifa tardía donde
esperaban temprana. Se cambió el default de esa fecha de corte a
"dentro de un año" relativo al reloj real en vez de una fecha fija, para
que no se vuelva a romper solo por el paso del tiempo (los tests que
necesitan tarifa tardía la overridean explícitamente, sin cambios). También
se agregó, a pedido de Joaco, un banner "¡Últimos cupos! Anotate ya" en el
hero del home, reemplazando el bloque de estadísticas de cupos que él mismo
había comentado — píldora con el acento naranja de marca (`--pop`), sin
depender de `capacity.available` (es un mensaje de urgencia, no un contador
en vivo; `getCapacity()` se dejó sin usar en la página por si se quiere
reactivar el contador real más adelante). Probado en dev con capturas de
pantalla (cambié `priceChangeAt` a una fecha de prueba y confirmé que los
tres lugares la reflejan). Typecheck limpio, build de producción OK, suite
completa verde: 197 tests.

Pantalla de inscripciones cerradas con contacto para lista de espera
(2026-11-30): las inscripciones se cerraron (el torneo va a ser de 52
equipos, no 64 — ver nota de la sesión sobre grupos/copas no potencia de 2,
sin implementar todavía) y Joaco pidió cambiar el cartel genérico de
`/inscripcion` cuando `registrationIsOpen()` da `false`. Antes decía "Las
inscripciones no están abiertas / Todavía no se habilitó la inscripción" —
ahora dice "Las inscripciones están cerradas" y agrega una tarjeta con
acento naranja ("¿Te quedaste afuera?") con un botón de WhatsApp a Eugenia
Caratti (+54 9 11 3320-2359, mensaje precargado) y el número también como
link `tel:`, para anotarse a mano en lista de espera mientras no hay cupos
(`app/(public)/inscripcion/page.tsx`). Es manual a propósito — distinto del
`WaitlistForm` real que ya existe para cuando el torneo está abierto pero
lleno (`capacity.isFull`): acá el torneo ni siquiera está con inscripción
abierta, así que no tiene sentido ofrecer el formulario automático. Sin
cambios de schema ni de lógica de negocio — solo copy y un bloque de UI
nuevo. Probado en dev cerrando la inscripción a mano (`registrationClosesAt`
en el pasado) y restaurándola después; confirmado que el link de WhatsApp y
el `tel:` arman bien la URL. Typecheck limpio, build de producción OK,
suite completa verde: 197 tests.

Asignación de copas por promoción cruzada + volver a rehacer grupos sin
perder nada + sacar el indicador de copa de la vista de grupos (2026-12-04):
el torneo pasó a ser de 56 equipos (14 grupos de 4), que no es potencia de
2 — la restricción que ya se había detectado antes (ver nota del
2026-11-20 sobre 52/13 grupos). Joaco pidió una regla de promoción
específica: Oro = 1os + 2 mejores 2dos (16), Plata = resto de 2dos + 4
mejores 3ros (16), Bronce = resto de 3ros + 6 mejores 4tos (16), Madera =
resto de 4tos (8) — las cuatro dan potencia de 2, sin necesidad de byes.
Se agregó una tercera estrategia `GROUP_POSITION_WITH_PROMOTION` a
`CupAssignmentStrategy` (enum, migración aditiva) y un campo nuevo
`TournamentConfig.cupPromotionCounts Int[]` (migración
`20261204225639_add_cup_promotion_counts`, columna nueva con default
`[]` — no rompe nada existente). `assignCups()` en `lib/tournament/cups.ts`
ahora arma "pools" de equipos por posición de grupo y, cuando hay
promoción configurada, cada copa se lleva el resto de su posición propia
más los N mejores de la posición siguiente (ordenados por el mismo criterio
de desempate que ya se usa dentro de un grupo), en cascada — sin
`promotionCounts` (default) se comporta exactamente igual que antes
(compatibilidad verificada con toda la suite existente sin tocarla).
`generateCups()` en `lib/services/cups.ts` dejó de asumir una única
`cupSize` compartida: valida y arma la llave de cada copa con su propio
tamaño (antes rompía con copas de tamaño desparejo o grupos incompletos
usando un solo chequeo global). Nuevo campo en Configuración → "Asignación
de copas" → "Por posición con promoción cruzada" + "Promoción entre copas"
(ej. "2, 4, 6") — **hay que activarlo a mano en producción, no se activa
solo con el deploy**. También se sacó el puntito de color y el texto
ORO/PLATA/BRONCE/MADERA de `StandingsTable` (ya no tiene sentido mostrar
"a qué copa va" por posición fija cuando hay promoción cruzada) y la
leyenda "1º→Oro…" de `/torneo`.

Además, a pedido de Joaco ("no me quedaron plasmados algunos equipos en
los grupos porque armaron los grupos antes"): se agregó
`reopenGroupsForRedraw` en `app/(admin)/admin/torneo/actions.ts` — botón
"Volver a rehacer grupos" en `/admin/torneo`, visible cuando los grupos ya
están publicados pero todavía no hay ningún resultado cargado. Vuelve el
torneo a `REGISTRATION_CLOSED` sin tocar los datos de grupos/fixture (ya
se podían rehacer en ese estado, `saveGroupAssignment`/
`generateGroupPhaseFixture` los reemplazan enteros la próxima vez que se
usan) — el valor real es ocultar de `/torneo` público los grupos
incompletos mientras se corrigen, y volver a exigir "Publicar grupos y
fixture" para re-notificar a los equipos. Se rechaza explícitamente si ya
hay resultados de grupo cargados.

Probado de punta a punta en dev con datos reales a través del navegador
(no solo tests): Configuración guardó y persistió correctamente la nueva
estrategia + "2, 4, 6"; se armaron 56 equipos en 14 grupos reales vía
"Sortear automáticamente", se generó el fixture (84 partidos), se publicó,
se probó "Volver a rehacer grupos" (status volvió a "Inscripción cerrada"
sin perder los 14 grupos) y se volvió a publicar; se jugaron los 84
resultados y se generaron las copas desde el botón real de la UI →
"Copas generadas: ORO, PLATA, BRONCE, MADERA · 52 partidos" (15+15+15+7,
exactamente lo esperado); se confirmó en `/torneo` público que la llave de
Madera se dibuja correctamente como Cuartos→Semifinal→Final (8 equipos,
sin Octavos) sin haber tenido que tocar `BracketView`. También se agregó
un test de integración nuevo (`tests/integration/cups.test.ts`) que
reproduce este mismo escenario (56 equipos/14 grupos/promoción 2,4,6) de
punta a punta, y 7 tests unitarios nuevos en `tests/unit/cups.test.ts`
para `assignCups` con promoción.

De paso se encontró y arregló otra fecha fija en los tests que ya había
quedado en el pasado (mismo patrón que `priceChangeAt` el 2026-11-20):
`seedTournament()`'s default `registrationClosesAt` estaba fijo en
2026-12-01 y, al pasar esa fecha, empezó a tirar "El período de
inscripción terminó" en 31 tests de registro/pagos. Se cambió a relativo
al reloj real (+1 año), igual que se hizo con `priceChangeAt`.

Typecheck limpio, build de producción OK, suite completa verde: 205 tests
(197 + 7 unitarios + 1 de integración nuevos).

**Pendiente para activar esto en producción (lo tiene que hacer Joaco, no
se activa con el deploy):**
1. Aplicar la migración contra Neon: `npm run db:deploy` con las variables
   de entorno de producción (`DATABASE_URL`/`DIRECT_URL` del pooler/directo
   de Neon) — **tiene que correr antes de que el deploy nuevo quede activo**,
   porque el Prisma Client nuevo espera la columna `cupPromotionCounts`; si
   el código nuevo corre contra la DB vieja sin la columna, cualquier
   página que lea `TournamentConfig` (son casi todas) tira error.
2. Una vez migrado: entrar a `/admin/configuracion` → "Asignación de
   copas" → elegir "Por posición con promoción cruzada" → cargar "2, 4, 6"
   en "Promoción entre copas" → Guardar.

Botón para borrar grupos/fixture y poder cambiar "Equipos máximos" /
"Cantidad de grupos" (2026-12-04, mismo día): apenas activado lo de
arriba, Joaco no podía editar "Equipos máximos" (seguía en 52) para
pasarlo a 56 — esos campos quedan bloqueados en Configuración mientras
existan grupos o partidos (`structureLocked` en
`updateTournamentConfig`), porque ya había grupos armados para los 52
originales. No había ninguna forma de desbloquearlos sin usar "Vaciar
torneo" (que borra también equipos/jugadores/pagos — inaceptable con
equipos reales ya confirmados). Se agregó `clearGroupsAndFixture()` en
`lib/services/groups.ts`: borra grupos, `GroupTeam`, partidos/rondas de
grupo **y copas/partidos de copa si llegaran a existir** (sin tocar
`Team`/`Player`/`Registration`/`Payment`), rechazando si hay cualquier
resultado cargado (de grupos o de copas) — mismo criterio de seguridad que
`saveGroupAssignment`. Hace falta borrar copas también porque
`updateTournamentConfig` bloquea con CUALQUIER partido del torneo, no solo
los de fase de grupos (se encontró este caso borde probando en dev: borrar
solo los partidos de grupo no alcanzaba para destrabar los campos si
habían quedado copas de una prueba anterior). Botón "Borrar grupos y
fixture" nuevo al lado del aviso de bloqueo en
`/admin/configuracion` (`clearGroupsAction` + `ActionButton`, con
confirmación). Probado en dev: con grupos+fixture ya armados, los campos
estaban deshabilitados; tras borrar, se habilitaron solos (sin ni
recargar la página) y se pudo cambiar a 56/14. 3 tests de integración
nuevos en `tests/integration/groups.test.ts` (borra todo sin tocar
equipos; rechaza con resultados cargados; también borra copas
huérfanas). Suite completa verde: 208 tests. Sin cambios de schema —
no hace falta migración para este commit.

Fix: no se podía guardar Configuración con grupos/fixture ya creados
(2026-12-06): Joaco probó guardar la configuración (sin tocar "Equipos
máximos"/"Cantidad de grupos"/"Equipos por grupo") y le rechazó los tres
campos con "Expected number, received nan", aunque no los había
modificado. Causa: un `<input disabled>` no se incluye en el `FormData`
del submit (comportamiento estándar del browser) — esos tres campos
quedan `disabled` cuando ya hay grupos/fixture (`structureLocked`), así
que al guardar llegaban como `undefined`, `z.coerce.number()` los
convertía en `NaN` y la validación los rechazaba — bloqueando el guardado
de **cualquier otro campo** del formulario, no solo de estructura, apenas
el torneo tenía grupos armados. Se arregló en
`app/(admin)/admin/configuracion/config-form.tsx`: cuando están
bloqueados, el input visible queda sin `name` (sigue disabled, se ve
igual) y se agrega un `<input type="hidden">` al lado con el mismo
`name` y el valor real, que si viaja en el submit. Probado en dev con
los 14 grupos ya armados (mismo escenario exacto): antes, guardar sin
tocar nada tiraba los tres errores; después, guarda bien. Typecheck,
build y los 208 tests, todos verdes — no hizo falta ningún test nuevo
(es un bug de serialización de formulario, no de lógica de negocio).

Auto-regenerar fixture/copas al guardar Configuración, si no hay
resultados (2026-12-06): Joaco pidió que los cambios de Configuración se
reflejen solos "en todas las vistas del torneo", sin tener que acordarse
de ir a Torneo y apretar "Regenerar fixture" a mano — veníamos de
confirmarle que el recambio entre tandas y la pausa de riego ya se sumaban
bien en el motor (`scheduleMatches`), pero el fixture ya generado no se
actualizaba solo al cambiar esos valores en Configuración. Se acotó el
alcance con 3 preguntas: (1) sí, auto-regenerar mientras no haya
resultados — (2) si ya hay resultados, no tocar nada y avisar por qué,
nunca perderlos en silencio — (3) los precios quedan tal cual están
(congelados en cada inscripción ya cotizada, no se toca ese
comportamiento). `updateTournamentConfig` (`lib/services/config.ts`)
ahora detecta si cambió algo que afecta el armado de horarios
(`matchDurationMin`, `turnoverMin`, `waterBreakEveryMatches`,
`waterBreakMinutes`, `fieldCount`) y, si cambió: si hay partidos de grupo
sin ningún resultado, llama a `generateGroupPhaseFixture()` solo; si ya
hay resultados de grupo, no toca nada y agrega un warning explicando por
qué; mismo criterio para copas con `generateCups()`. Se agregó un campo
`notices` (distinto de `warnings`, estilo verde en vez de amarillo) al
resultado de `updateTournamentConfig`/`saveConfig`/`ConfigState` para los
mensajes de confirmación ("Fixture de grupos regenerado..."). También se
agregaron más `revalidatePath` en `saveConfig` (`/admin/torneo` y sus
subpáginas, `/mi-equipo`) para que el panel se vea actualizado sin
recargar a mano — las páginas públicas (`/`, `/torneo`, `/equipos/[id]`)
ya eran `force-dynamic` de antes, así que siempre mostraban el dato real
en cada visita. Probado en dev de punta a punta: con 14 grupos y 0
resultados, cambiar el recambio de 5 a 8 regeneró el fixture solo (el
salto entre tandas pasó de 20 a 23 minutos) y mostró el aviso verde en
Configuración. 2 tests de integración nuevos en
`tests/integration/admin.test.ts` (regenera cuando no hay resultados;
no toca nada y avisa cuando ya los hay). Sin cambios de schema. Typecheck
limpio, build de producción OK, suite completa verde: 210 tests.

Árbitros: asignación por partido con chequeo de conflicto de tanda +
descargar fixture en Excel (2026-12-06): Joaco pidió, para `/admin/torneo`,
un botón "Descargar fixture" en Excel (grilla: filas = tanda/horario,
columnas = cancha, con un espacio visible para el árbitro de cada partido)
y un `<select>` por partido para asignar árbitro de una lista — con la
restricción de que ese árbitro no juegue en ningún equipo de esa misma
tanda (todos los partidos de una tanda son simultáneos). Confirmado con
Joaco: solo en el panel de staff (nunca público), y los árbitros son una
mezcla de jugadores de algún equipo (hay que chequear conflicto) y
externos sin equipo (siempre disponibles). Se agregó el modelo `Referee`
(migración `20261206193545_add_referees`, aditiva: `teamId` opcional para
ligarlo a un equipo) y `MatchSlot.refereeId` — el árbitro se liga al
*slot* (tanda + cancha), no al partido en sí, porque el conflicto depende
de la tanda. Capa de servicio nueva `lib/services/referees.ts`:
`listReferees`/`createReferee`/`deleteReferee`, `getAvailableReferees(
tournamentId, roundId)` (todos los árbitros sin equipo + los que sí tienen
equipo pero ese equipo no juega en esa tanda), `assignReferee(slotId,
refereeId)` (vuelve a validar el conflicto server-side, nunca confía solo
en lo que ofreció el `<select>`) y `getFullSchedule(tournamentId)` (todos
los partidos del torneo — grupos y copas juntos — con cancha/tanda/árbitro,
para la grilla y el Excel). Página nueva `/admin/torneo/arbitros`: alta/baja
de árbitros (nombre + equipo opcional) y la grilla completa tanda×cancha
con un `<select>` por partido (ya filtrado por conflicto) que asigna al
tiro. `lib/xlsx.ts` ganó `toFixtureGridXlsx()` (grilla con celdas de varias
líneas — grupo/copa, enfrentamiento, "Árbitro: <nombre>" o una línea en
blanco para completar a mano si no se asignó — pensada para imprimir) y
`app/api/admin/export/fixture/route.ts` sirve el `.xlsx` (mismo patrón que
los export de equipos/jugadores que ya existían). Link "Árbitros y
descargar fixture" agregado en `/admin/torneo`. Probado en dev de punta a
punta por navegador: con el fixture real de 14 grupos (84 partidos, 6
canchas), un árbitro externo apareció disponible en todas las tandas; un
árbitro ligado a un equipo desapareció de la lista justo en las tandas
donde ese equipo juega (confirmado también a nivel de servicio: forzar esa
asignación igual se rechaza, por las dudas); se asignó uno sin conflicto, persistió
tras recargar, y el Excel descargado mostró la grilla completa con el
árbitro asignado en esa celda y "Árbitro: _______________" en las demás.
7 tests de integración nuevos en `tests/integration/referees.test.ts`.
Typecheck limpio, build de producción OK, suite completa verde: 217 tests.

Reformateo del Excel del fixture para calcar la planilla real de la
organización (mismo día, 2026-12-06): Joaco mandó una captura de la
planilla de Google Sheets que ya usan para planificar el día del torneo y
pidió que el Excel se parezca lo más posible, agregando el árbitro. Se
rehizo el armado de filas: dos columnas de etiqueta ("Tanda": T1, T2…,
8vos, 4tos, Semis, Final — y "Hora"), una columna por cancha con el
número arriba, y **una fila propia por cada pausa** ("R1", "R2"… para
las pausas de riego, "Pausa" para el cambio de fase de grupos a copas),
intercalada en el momento exacto en que arranca — se calcula comparando
el horario real de cada tanda contra la tanda anterior más
`matchDurationMin + turnoverMin`; cualquier diferencia mayor a eso es una
pausa. Cada partido se pinta con un color fijo por grupo/copa (paleta de
18 colores pastel, cíclica si hace falta), para poder seguir a un grupo
de un vistazo en toda la planilla, igual que en la referencia — se sacó
el texto "Grupo X" de la celda (ya no hace falta, lo dice el color) y
quedó solo "Equipo A vs Equipo B" + "Árbitro: <nombre o línea en
blanco>". Nueva función `getFixtureExportData()` en
`lib/services/fixture-export.ts` (arma toda esta estructura — códigos de
tanda, filas de pausa, colorKey por celda — a partir de
`getFullSchedule()`, al que se le agregaron los campos crudos
`groupName`/`cupName`/`bracketRound` para no tener que parsear el texto
armado de `competitionLabel`). `toFixtureGridXlsx()` en `lib/xlsx.ts` se
reescribió para esta estructura (filas de partido vs. filas de pausa
fusionadas, color por celda). Simplificación consciente: en la
referencia de Joaco la fila de encabezado agrupaba las canchas de a
pares bajo "CANCHA 1"/"CANCHA 2" — no se replicó ese agrupamiento
(no se pudo confirmar qué representa en su plantilla real) y se dejó un
encabezado de dos filas más simple (número de cancha arriba, nombre
abajo); se puede ajustar si hace falta. Probado en dev con el fixture
real (14 grupos, 84 partidos): el Excel resultante arrancó "T1 12:00,
T2 12:20, T3 12:40, T4 13:00, R1 13:20, T5 13:30…" — coincide con los
horarios de la planilla de referencia que mandó Joaco. 1 test de
integración nuevo en `tests/integration/fixture-export.test.ts` (códigos
de tanda, posición exacta de la fila de pausa, colorKey por grupo).
Typecheck limpio, build de producción OK, suite completa verde: 218 tests.

Separar el botón de "Árbitros" del de "Descargar fixture" (mismo día,
2026-12-06): quedaban como un solo link "Árbitros y descargar fixture" en
`/admin/torneo`. Joaco pidió separarlos: ahora `/admin/torneo` tiene dos
botones independientes ("Descargar fixture (Excel)" que pega directo a
`/api/admin/export/fixture`, y "Árbitros" que va a `/admin/torneo/arbitros`);
se sacó el botón de descarga que estaba duplicado arriba de la página de
Árbitros. Sin cambios de lógica. Typecheck limpio, build OK, suite
completa verde: 218 tests.

Árbitro editable desde Resultados de grupos (mismo día, 2026-12-06): Joaco
pidió poder ver y cambiar el árbitro de cada partido directo desde
`/admin/torneo/resultados`, sin tener que ir a `/admin/torneo/arbitros`.
Se agregó un `<select>` de árbitro arriba de cada partido (mismo patrón de
`useTransition` + reasignación optimista que ya usaba la grilla de
Árbitros), que reusa la misma acción de servicio `assignReferee()` — así
que el chequeo de conflicto de tanda (un árbitro ligado a un equipo no
aparece en las tandas donde ese equipo juega) aplica igual acá. Para esto
`FixtureMatchView`/`getGroupFixture()` (`lib/tournament/groups-view.ts`)
ganaron los campos `slotId`, `refereeId`, `refereeName`; la página calcula
los árbitros disponibles por tanda igual que en Árbitros (a partir de los
equipos que ya tiene cargados, sin pegarle de nuevo a la base). Nueva
`assignRefereeAction` en `app/(admin)/admin/torneo/resultados/actions.ts`;
ambas páginas (`resultados` y `arbitros`) ahora se revalidan una a la otra
al asignar, para que un cambio hecho desde cualquiera de las dos se vea
reflejado en ambas. Probado en dev con el fixture real (14 grupos, 84
partidos): aparece un select por partido, asignar funciona y persiste, y
"Jugador Equipo01" desaparece de las opciones justo en las 3 tandas donde
Equipo01 juega (confirmado por Playwright comparando los nombres de
equipo reales de cada fila, no el texto del propio árbitro). Sin tests de
integración nuevos — la lógica de conflicto ya está cubierta por
`tests/integration/referees.test.ts`; esto es solo wiring de UI. Typecheck
limpio, build OK, suite completa verde: 218 tests.

Rediseño de la fila de partido en Resultados, todo en una línea (mismo
día, 2026-12-06): Joaco pidió que quedara "todo en una misma línea, más
prolijo" — antes cada partido ocupaba 4 líneas apiladas (cancha/grupo,
árbitro, goles, acciones). Se reemplazó la `<table>` por un grid CSS
(`grid-cols-[108px_1fr_auto_1fr_188px_1fr]`) donde cada partido es un
`<form className="contents">` con 6 columnas alineadas entre todas las
filas: cancha/grupo, equipo local, goles o walkover, equipo visitante,
árbitro, acciones (Walkover/Goles + Guardar + badge/error). `display:
contents` en el form deja que sus hijos participen directo del grid del
padre sin romper la semántica de formulario. Sin cambios de lógica ni de
servicios. Probado visualmente en dev (capturas con el fixture real de 84
partidos): queda una fila prolija por partido, columnas alineadas, y el
modo walkover (que es más ancho que los inputs de goles) no rompe el
alineado porque la columna usa ancho `auto`. Typecheck limpio, build OK,
suite completa verde: 218 tests.

Select de árbitro buscable + matching por similitud en la importación
(mismo día, 2026-12-06): con ~100 árbitros cargados, elegir de un
`<select>` nativo era lento. Se armó `components/referee-combobox.tsx` —
un input que al escribir filtra la lista (sin tildes/mayúsculas), se
navega con flechas + Enter, tiene opción "— Sin árbitro —" para
desasignar, y cierra solo al clickear afuera — y se usa tanto en la
grilla de `/admin/torneo/arbitros` como en el select de
`/admin/torneo/resultados`; sigue guardando el id elegido (lo que se
escribe es solo para buscar, nunca se manda como valor).

Además, Joaco pidió que el cruce de `scripts/import-referees.ts` fuera
"por similitud" — el matching anterior (nombre exacto o mismo
multiconjunto de palabras) no enganchaba el caso real de que la lista de
árbitros tenga el nombre acortado (ej. "Fausto Bertinat" sin el segundo
apellido, cuando el jugador está cargado como "Fausto Bertinat Gonnet").
Se reescribió `matchScore()`: 1 = mismo nombre; 0.9 = un nombre está
contenido token a token en el otro (tolerando además un error de tipeo de
una letra por palabra, vía distancia de Levenshtein, siempre que la
palabra tenga 4+ letras para no confundir "de"/"la") — se liga directo;
0.5 = coincidencia parcial (algunas palabras en común pero no todas) — no
se liga solo, queda marcado "A REVISAR" en el reporte. Si el mejor score
lo alcanzan jugadores de más de un equipo, también queda "A REVISAR" en
vez de adivinar. Probado con casos sueltos (no contra la base real, que
vive en prod): "fausto bertinat" vs "Fausto Bertinat Gonnet" liga con
0.9 como se pidió; "Sofia Gandola" vs "Juan Gandola" NO liga (un solo
apellido en común no alcanza); "Pedro Forti" vs "Pedro Fortti" liga
tolerando el typo. Typecheck limpio, suite completa verde: 218 tests,
build OK.

Lista de árbitros compacta en `/admin/torneo/arbitros` (mismo día,
2026-12-06): Joaco corrió el import real contra producción (sin necesitar
deploy — el script corre con `tsx` aparte del código de la app) y la
lista de ~102 árbitros, mostrada como pastillas sueltas que se iban
envolviendo línea tras línea, pasó a ocupar media pantalla y "molestaba
visualmente". Se cambió `referee-manager.tsx`: la lista ahora arranca
colapsada (solo un link "Ver lista completa (102)"), y al abrirla queda
en una caja compacta con scroll propio (`max-h-72 overflow-y-auto`),
pastillas más chicas (`text-xs`), y un buscador arriba para filtrar por
nombre o equipo (mismo filtro sin tildes/mayúsculas que ya se usaba en
otros lados). Probado en dev sembrando 100 árbitros de prueba para
replicar la escala real (borrados después, no tocan producción):
colapsada no ocupa casi nada, expandida queda contenida y se filtra bien
al escribir. Typecheck limpio, suite completa verde: 218 tests, build OK.

`scripts/import-referees.ts` ahora se puede correr varias veces sin
duplicar ni perder nada (mismo día, 2026-12-06): Joaco preguntó si hacía
falta correr algo para que vuelva a cruzar árbitros ya cargados contra
jugadores, ahora que el matching mejoró. Antes el script salteaba
cualquier árbitro cuyo nombre ya existiera en la base, aunque hubiera
quedado "externo" la primera vez — correrlo de nuevo no hacía nada. Ahora:
un árbitro ya ligado a un equipo no se toca (puede venir de este script o
de una asignación manual hecha después desde la UI); uno que ya existe
pero sigue externo se vuelve a intentar cruzar con el matching actual, y
si ahora encuentra equipo, se actualiza (`db.referee.update`) en vez de
crearse de nuevo — se reporta como "RE-LIGADO". Probado en dev simulando
el escenario real (árbitro ya cargado como externo + jugador nuevo que
ahora sí matchea): la corrida lo re-liga, `--apply` lo persiste, y una
tercera corrida ya no lo vuelve a tocar ("sin cambios"). Por eso, para
recuperar los casos que quedaron "externo" por el matching viejo, alcanza
con volver a correr el mismo comando de siempre (`--apply` incluido);
no hace falta borrar nada antes. Typecheck limpio, suite completa verde:
218 tests.
