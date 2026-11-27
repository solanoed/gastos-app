# Deudas (Me deben / Debo): reporte de construcción

Fecha: 27 nov 2026. Base: commit `5183efd`. `DB_VERSION` 4 → **5**.

## Qué se construyó

### Modelo (migración v4 → v5)
Se agregan tres columnas a `movements`, siguiendo el patrón de bolsillos: se reutilizan los tipos y `settled`, sin tablas nuevas.

| Columna | Uso |
|---|---|
| `due_date TEXT NULL` | Vencimiento opcional (YYYY-MM-DD) de un `lent` o `borrowed`. |
| `debt_id INTEGER NULL REFERENCES movements(id) ON DELETE SET NULL` | **Abono**: un `income` (me pagan un `lent`) o un `expense` (pago un `borrowed`) que apunta a la deuda original. |
| `group_id INTEGER NULL REFERENCES movements(id) ON DELETE CASCADE` | **Parte de un pago grupal**: un `lent` a una persona dentro del movimiento `group`. |

Nuevo `MovementType` **`'group'`** ("Pago grupal"). Se agregó a `MOVEMENT_TYPE_LABEL`, a los filtros de Historial y al enum `tipo` de `buscar_movimientos` en `server/src/ai/tools.ts`.

**Estado derivado** (`lib/debts.ts`): lo que falta es el monto original menos la suma de los abonos. El estado es *pendiente* si no hay abonos, *parcial* si hay alguno y *pagada* si no falta nada (o si se saldó a mano). Cuando lo que falta llega a 0, `refreshDebtSettled` pone `settled = 1` en la deuda. Si se borra o reduce un abono, la deuda se reabre.

### Decisiones de diseño (donde el spec chocaba con el modelo)
1. **`debt_id` y `group_id` separados**, como pide el spec. Una parte de un grupo es un `lent` normal (con `group_id`), y sus abonos usan `debt_id` como cualquier otra deuda.
2. **Abono histórico = `debt_id` con `settled = 1`.** El abono sembrado de $1.400.000 de Ricardo ya estaba en la cuenta antes de usar la app. Si contara como ingreso, inflaría en $1,4 M el saldo libre de Bolsillos y los ingresos de noviembre. Por eso `accountTotals` y `monthTotals` excluyen `debt_id IS NOT NULL AND settled = 1`, y el servidor hace lo mismo en `resumen_mes`. La hoja "Abonar" ofrece la misma opción ("Ya lo había registrado"). Un abono normal (`settled = 0`) sí entra o sale de la cuenta.
3. **Pago grupal en la cuenta y en el consumo.** El total sale completo de la cuenta: `group` cuenta como gasto en efectivo en `accountTotals`, en `monthTotals.expenseCash` y en el "Gastos" de Historial. En "¿En qué se fue la plata?" y en la serie de 6 meses, en cambio, solo cuenta **mi parte** (el total menos las partes de los demás). Lo que te devuelven entra como abono (`income`).
4. **Los abonos no son consumo**: `spendingByCategory` y `monthlyExpenseSeries` excluyen `debt_id IS NOT NULL`.
5. **Inconsistencia previa, sin cambiar**: un `lent` suelto nunca restó del saldo libre (así estaba antes). Ahora su abono (`income`) sí suma. Así se refleja la plata que vuelve. Si se quiere un ciclo neutro, se marca el abono como "Ya lo había registrado".
6. **Borrados**: al borrar una deuda se borran sus abonos históricos. Los abonos que pasaron por la cuenta quedan como ingreso o gasto suelto (`SET NULL`). Al borrar un grupo se borran sus partes. Al editar un grupo no se puede quitar ni dejar por debajo de lo abonado a una persona que ya devolvió plata.
7. **Una sola función de abono**: `registerAbono` en `repo.ts`. La usan el botón "Abonar" (`components/abono-sheet.tsx`) y el selector "Abonar a una deuda" del formulario de movimiento. Las dos pasan por `createMovement` con `debt_id`, que valida el tipo y no deja pagar más de lo que falta. Al editar un abono desde el formulario se usa `updateMovement` con `debt_id`, que recalcula la deuda anterior y la nueva.

### Pantallas
- **`/deudas`** (pantalla de pila, sin pestaña nueva). Muestra los totales Me deben / Debo y los botones "Me deben", "Debo" y "Pago grupal". Tiene una sección **Por vencer / Vencidas** (vencidas o con vencimiento en ≤ 7 días, ordenadas por fecha) con el botón **Recordar** por WhatsApp para cada deuda. Después vienen las secciones **Me deben** y **Debo**, agrupadas por persona: nombre y saldo, y debajo cada deuda con su concepto, fecha, estado, lo abonado, el vencimiento, lo que falta y un botón "Abonar". Al tocar la persona se abre su detalle; al tocar una deuda se abre la deuda.
- **Personas**: una tarjeta "Deudas" lleva a `/deudas`, y hay un botón "Pago grupal".
- **Inicio**: la sección "Me deben / Debo" ahora se llama "Deudas" y lleva a `/deudas`. Muestra la lista Por vencer / Vencidas (hasta 5).
- **Detalle de persona**: el saldo descuenta los abonos. Hay una sección "Deudas abiertas" con el estado y los botones **Abonar** y **Recordar** por deuda. "Cobrar" usa lo que falta de cada deuda e incluye el vencimiento.
- **Detalle de movimiento**:
  - Una deuda muestra el vencimiento, el estado, una barra con lo abonado y lo que falta, los botones Abonar y Recordar, y la lista de sus abonos.
  - Un abono muestra "Abono a la deuda …" y el botón "Ver la deuda".
  - Un pago grupal muestra el reparto: mi parte, cuánto ha devuelto cada persona, lo que falta y un botón "Abonar" por parte.
  - Una parte de un grupo tiene el botón "Ver el pago grupal".
- **Formulario de movimiento**:
  - En una deuda hay un campo "Vence (opcional)", con los atajos 7, 15 y 30 días, y se puede editar.
  - Un ingreso o un gasto ahora acepta una persona opcional. Si esa persona tiene deudas abiertas en la dirección correcta, aparece "Abonar a una deuda" con chips de concepto y cuánto falta. Al elegir una, el movimiento queda vinculado y también se ofrece "Designar a un bolsillo".
- **Hoja Abonar**: monto (con "Todo" y "La mitad"), fecha, "Lo recibo/pago ahora" o "Ya lo había registrado", el chip **Designar a un bolsillo** y un comprobante. Al designar, crea el mismo `pocket_in` que el "Designar" de bolsillos.
- **Pago grupal** (`components/group-form.tsx`): total, concepto, categoría, fecha y recibo (foto o PDF). Para el reparto se agregan personas (escritas, desde contactos o con chips), se pone el monto de cada una y está el botón **Repartir en partes iguales** (con "Me incluyo"; los pesos que sobran por redondeo van a mi parte). Se muestra mi parte en vivo.
- **Historial**: hay un filtro "Pago grupal". Cada pago grupal sale como **una sola fila** ("Pago grupal · concepto", con lo que te deben y tu parte), porque las partes se ocultan con `hideGroupParts`. Los abonos salen como "Abono de Ricardo · Deuda: Préstamo ($2.800.000)", con su propio ícono. Las deudas muestran "parcial", "pagada", "vencida" o "por vencer".
- **Recibos**: `components/attachments.tsx` (Cámara, Galería y **PDF** con `expo-document-picker`, que ya era dependencia). Guarda con `persistImage` en la tabla `attachments`. Los PDF se muestran como un ícono y se abren con `Linking`. El servidor ahora acepta `.pdf` en `/files` (`routes/files.ts`) y la subida usa el tipo `application/pdf`.
- **Bolsillos**: cuando un bolsillo queda corto, `pocketPlans` agrega `plan.fromDebts` con lo que sale de `debtBalances`, por ejemplo: "Ricardo te debe $5.100.000". Se muestra en la tarjeta del bolsillo y en la alerta de Inicio. Solo es texto; la lógica de saldos no cambió.

### Siembra (v4 → v5, `seedDebts` en `schema.ts`)
Solo corre si no hay una persona "Ricardo" con deudas, con la misma guarda que `seedPockets`. También corre en `restoreFromServer` si la copia es anterior a Deudas. Crea:
- Ricardo (primo de David), sin teléfono.
- `lent` $3.700.000, "Préstamo (registrado el 27 nov 2026)", fecha 2026-11-27.
- `lent` $2.800.000, el mismo concepto y la misma fecha, más un abono histórico (`income`, `settled = 1`) de $1.400.000, "Abono recibido antes de usar la app".

Resultado: lo que falta es $3.700.000 (pendiente) y $1.400.000 (parcial). Ricardo debe en total **$5.100.000**. El concepto aclara que la fecha es la del registro, no la del préstamo.

### Sync
- `app/src/lib/sync.ts`: se agregan `due_date`, `debt_id` y `group_id` a las columnas de `movements`. En `restoreFromServer` se usa `PRAGMA defer_foreign_keys = ON` dentro de la transacción, porque abonos y partes apuntan a otros movimientos y el orden de las filas en la copia no está garantizado.
- `server/src/tables.ts`: mismas columnas. La migración del servidor (`ADD COLUMN IF NOT EXISTS`) las crea sola. `/sync/push` sigue reemplazando todo con la foto del teléfono.
- `server/src/ai/tools.ts`: la herramienta `deudas` descuenta los abonos y devuelve, por deuda, el monto original, lo abonado, lo que falta, el estado y el vencimiento. `resumen_mes`, `gastos_por_categoria` y `gastos_por_mes` siguen las mismas reglas que la app (abonos históricos y pago grupal).

### Recordatorios
`expo-notifications` **no** es dependencia del proyecto, así que no se agregó (es nativa). Los recordatorios son la sección Por vencer / Vencidas (en Deudas e Inicio) y el botón Recordar por WhatsApp. **Paso siguiente:** notificación local el día del vencimiento con `expo-notifications`, que pide un build nuevo del APK.

## Archivos
**Nuevos**
- `app/src/app/deudas.tsx`
- `app/src/components/abono-sheet.tsx`
- `app/src/components/group-form.tsx`
- `app/src/components/attachments.tsx`
- `app/src/lib/debts.ts`
- `BUILD-REPORT-DEUDAS.md`

**Modificados**
- `app/src/db/schema.ts` (v5 + `seedDebts`)
- `app/src/db/types.ts`
- `app/src/db/repo.ts` (fragmentos SQL de deudas, `registerAbono`, `openDebts`, `createGroupPayment`/`updateGroupPayment`, `refreshDebtSettled`, totales)
- `app/src/lib/pockets.ts`
- `app/src/lib/sync.ts`
- `app/src/components/movement-form.tsx`
- `app/src/components/movement-row.tsx`
- `app/src/components/pocket-card.tsx`
- `app/src/app/_layout.tsx`
- `app/src/app/(tabs)/index.tsx`
- `app/src/app/(tabs)/personas.tsx`
- `app/src/app/(tabs)/historial.tsx`
- `app/src/app/persona/[id].tsx`
- `app/src/app/movimiento/[id].tsx`
- `server/src/tables.ts`
- `server/src/ai/tools.ts`
- `server/src/routes/files.ts`

## Verificación
1. `app/`: `npm install` terminó bien, y `npx tsc --noEmit` y `npx expo lint` (código de salida 0) pasaron sin errores.
2. `server/`: `npm install` (0 vulnerabilidades) y `npm run build` (tsc) pasaron sin errores.
3. **Prueba de lógica con SQLite real** (`node:sqlite`) en `/tmp/deudas-test/` (fuera del repo). Se corre con `node --import ./register.mjs test.mts` y usa el mismo cargador que la prueba de bolsillos. La base de partida se crea con el `schema.ts` de `5183efd` (v4). La prueba verifica:
   - La migración a 5 y la siembra de Ricardo: dos deudas y un abono; faltan **$3.700.000 y $1.400.000** (pendiente y parcial) y `debtBalances` y `peopleSummary` dan $5.100.000. El abono histórico no cambia el saldo libre ni los ingresos del mes. La siembra no se repite.
   - Abonos: pendiente → parcial → **pagada** (`settled = 1`). La deuda se reabre al borrar el abono y también al editarlo desde el formulario. Se rechazan el sobrepago y un abono de tipo equivocado. `openDebts` devuelve lo que falta.
   - Vencimientos: editar `due_date` no salda la deuda. `dueSoon` ordena vencidas y por vencer (≤ 7 días) y deja fuera una deuda lejana. El mensaje de recordatorio incluye lo que falta.
   - Un abono a algo que debo es un `expense` y no cuenta como consumo.
   - Pago grupal de $300.000 con dos partes de $100.000: total = partes + mi parte, rechaza partes que suman más que el total, Historial muestra una sola fila y el consumo es solo mi parte. Un abono de $40.000 a la parte de Ana **designado a "ahorros"** sube ese bolsillo y deja el saldo libre igual, y la parte de Beto no cambia. Al editar el grupo no se puede quitar a Ana, que ya abonó. Al borrar el grupo se borran sus partes.
   - Bolsillo TC corto: la sugerencia dice "Ricardo te debe $4.100.000 · …" (después de los abonos de la prueba).
   - `PRAGMA foreign_key_check` queda limpio e `integrity_check` da ok.
   - Extra (`fresh.mts`): una instalación nueva de 0 a 5 siembra a Ricardo con $5.100.000 y una segunda migración no duplica nada.

   Salida:
   ```
   Siembra: Ricardo 3.700.000 (pendiente) + 2.800.000 con abono 1.400.000 (parcial) = 5.100.000
   Abonos: pendiente -> parcial -> pagada, reabre al borrar, rechaza sobrepago
   Por vencer / Vencidas: Prueba Vencida venció hace 7 días · Ricardo vence en 4 días
   Grupo 300.000: Ana 100.000 (abonó 40.000 → ahorros) · Beto 150.000 · mi parte 50.000
   Sugerencia TC: Ricardo te debe $4.100.000 · Beto Prueba te debe $150.000 · y 2 más
   OK: todas las verificaciones pasaron
   Instalación nueva 0 -> 5: OK, Ricardo 5.100.000
   ```
4. **Vista previa web**: `npx expo export --platform web --output-dir dist-web`, servido con `python3 -m http.server 8080` desde `app/dist-web/` y túnel `localhost.run`. El dominio rotó durante la prueba: el primero (`de3173db23df96.app.lhr.life`) empezó a dar 502. **Dominio vigente** al terminar: **https://7133774dfced6d.app.lhr.life**. Puede volver a rotar; el actual está en `/tmp/deudas-test/tunnel.log`.

   Con curl desde afuera, por el túnel:
   - El índice da **200**.
   - Los chunks `deudas-*.js`, `personas-*.js`, `_layout-*.js`, `index-*.js` y `entry-*.js` (1,1 MB) dan **200** y son idénticos byte a byte a los de `dist-web`.
   - Los textos aparecen así:
     - "Deudas": en `_layout`, `personas` e `index`.
     - "Me deben" (7), "Pago grupal" (6) y "Abonar" (3): en las rutas descargadas.
     - "Por vencer / Vencidas": en `deudas`.

   Expo exporta cada pantalla como un chunk aparte, así que no todo está en un solo bundle.

   `app/dist-web/` no se commitea. La vista web solo comprueba que el bundle compila y se sirve; **no** se probó la UI en un navegador.

## Sin verificar
- **La UI en el teléfono**: no se abrió ninguna pantalla en un dispositivo ni en un emulador. Hay que revisar a mano:
  - la pantalla Deudas;
  - las hojas Abonar y Pago grupal (largas: puede hacer falta scroll);
  - el selector "Abonar a una deuda" del formulario;
  - los botones "Abonar" dentro de filas tocables (un `Pressable` dentro de otro).
- **Foto o PDF del recibo en el dispositivo**: no se probaron `expo-document-picker` ni la apertura de PDF con `Linking.openURL` sobre un `file://`. En Android puede no abrir el PDF por la restricción de URIs `file://`; si pasa, hace falta `expo-sharing` o un intent con `content://`, y queda como paso siguiente. La miniatura de PDF es solo un ícono.
- **`/sync/push` y `/sync/pull` contra el Postgres real**: solo se verificó que compila. Al desplegar, la migración del servidor crea `due_date`, `debt_id` y `group_id`, y `/files` acepta `.pdf`. No se reinició ni se tocó el servidor desplegado.
- **`restoreFromServer`**, con `defer_foreign_keys` y la siembra de Ricardo en una copia vieja: depende de `expo-file-system` y no se pudo probar en Node.
- **Notificaciones locales**: no se implementaron (ver Recordatorios).
- **Chat e IA**: el parser local del chat no crea pagos grupales ni abonos. Eso se hace desde los formularios.
- La prueba anterior de bolsillos (`/tmp/bolsillos-test/test.mts`) espera `user_version = 4` y ya no aplica tal cual con `DB_VERSION = 5`.
