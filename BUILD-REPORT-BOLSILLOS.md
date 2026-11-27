# Bolsillos: reporte de construcción

## Corrección del 27 nov 2026 (datos reales del extracto MasterCard 4942)

La primera versión de la prueba tomaba como obligación del 2 dic el "pago total" de $4.906.293 y sugería mover $1.855.553. Eso estaba mal. David re-chequeó el extracto y los números correctos son estos:

- **Lo que vence el 2 dic en pesos es el mínimo, $3.050.406:** cuota 1/3 de la nevera ($927.944) + Bourbon Street ($1.070.850) + 10 cargos más ($1.051.612). El bolsillo TC ($3.050.740) **ya lo cubre** y sobran $334.
- **El "pago total" ($4.906.293) incluye $1.855.887 de cuotas futuras a 0%** de la nevera Samsung ($2.783.831, Mercado Pago 23 oct, 3 cuotas sin interés). Prepagarlas es opcional.
- **En dólares vence el 2 dic USD $148** (no $191: los $43 restantes son cargos posteriores al corte y van al próximo extracto). A TRM $3.631 son ≈ $537.388 y se pagan desde el bolsillo ahorros. Si solo pagara el mínimo de USD $5, el interés sería 2,1% mensual (unos $64 en total a 36 meses).
- **Calendario** (se paga solo desde TC + ahorros; el sueldo paga ICETEX):
  - 2 dic: COP $3.050.406 + USD $148.
  - ~2 ene: COP $927.944 (nevera 2/3) + USD $43 (≈ $156.133).
  - ~2 feb: COP $927.943 (nevera 3/3, la última).

Qué cambió en el código (sin reescribir la funcionalidad):
- **La sugerencia de la tarjeta ya era el mínimo.** `cardPaymentsForMonth` suma solo las cuotas del mes; el error estaba en los datos de la prueba. Ahora la UI lo dice: "Cuotas de diciembre: $X · Es el mínimo en pesos: la suma de las cuotas de diciembre".
- **Prepago opcional.** `Obligation.prepay` suma las cuotas futuras (después del mes de la obligación) de compras a varias cuotas con tasa 0. Sale de `cardPaymentsForMonths(db, meses, tarjeta, { zeroRateInstallments: true })`, una variante de `cardPaymentsForMonth` que hace una sola consulta para varios meses y acepta un filtro. No hay montos fijos en el código. La tarjeta del bolsillo muestra "Prepago opcional: $X en cuotas futuras a 0%" y ese valor no entra en `remaining` ni en `toMove`.
- **USD (solo visualización), DB_VERSION 4:** `ALTER TABLE pockets ADD COLUMN usd_due INTEGER NULL` y `usd_rate INTEGER NULL`. Se editan en el formulario del bolsillo solo cuando está vinculado a una tarjeta; sin tarjeta, `savePocket` los guarda en NULL. La tarjeta del bolsillo muestra "Pendiente USD $148 (≈ $537.388 a TRM $3.631)". En el detalle hay un botón "Pagar USD desde un bolsillo": abre "Pagar" con el primer bolsillo sin obligación (ahorros), el monto en pesos y el concepto "Pago USD <tarjeta>". Al guardar, se registra un `pocket_out` y se limpia `usd_due`; la TRM se conserva. El USD nunca suma al faltante en pesos.
- **Para que un pago en USD no cuente como abono a las cuotas en pesos**, `pocketPaymentsBetween` excluye los conceptos que empiezan por "Pago USD" (constante `USD_PAYMENT_PREFIX` en `repo.ts`). Así no se rompe aunque se pague desde el bolsillo TC. Es una convención por concepto: si alguien lo cambia a mano en el formulario, ese pago sí abonaría.
- Sync: `usd_due` y `usd_rate` se agregaron a las columnas de `pockets` en `lib/sync.ts` y en `server/src/tables.ts` (bigint). La migración del servidor (`ADD COLUMN IF NOT EXISTS`) las crea sola. Una copia anterior las restaura en NULL.

**Para que la app calcule igual que el extracto:**
- La tarjeta debe tener **E.A. 0** en la app. Hoy no hay tasa por compra: `upsertPurchase` toma la tasa de la tarjeta para toda compra a más de 1 cuota. Con una E.A. > 0, la nevera saldría con interés y no aparecería como prepago a 0%.
- La nevera debe registrarse con **cuota fija de $927.944**, para que la última quede en $927.943. Sin cuota fija, las tres cuotas quedan en $927.943,67 y se redondean a $927.944.
- **`usd_due` / `usd_rate` no se siembran**: hay que escribir 148 y 3631 en "Editar bolsillo" de TC. Después del pago, `usd_due` queda vacío y para enero hay que escribir 43.

## Qué se construyó

**Bolsillos como entidades.** Tabla `pockets` con nombre, meta opcional y obligación vinculada opcional (una tarjeta con `card_id` o un recurrente con `recurring_id`). El saldo de cada bolsillo no se guarda: se calcula sumando sus movimientos (`pocket_in` − `pocket_out`).

**Pestaña "Bolsillos"** (`(tabs)/bolsillos.tsx`):
- Resumen con el total en bolsillos, el saldo libre de la cuenta y cuánto falta mover en total.
- Una tarjeta por bolsillo con su saldo, la meta y el progreso, la obligación vinculada con su fecha de vencimiento, y la sugerencia "Mueve $X a <bolsillo>". Esa sugerencia trae un botón para mover justo ese monto y un aviso si el saldo no alcanza: ámbar si falta, rojo si además vence en 7 días o menos.
- La lista sale ordenada: primero los bolsillos a los que les falta plata y vencen antes.
- Sección "Obligaciones sin bolsillo": tarjetas y gastos fijos con un pago próximo que aún no tienen bolsillo. Al tocar una se abre el formulario de bolsillo ya vinculado.

**Detalle** (`bolsillo/[id].tsx`): la misma tarjeta de saldo y sugerencia, los botones Meter / Sacar / "Pagar <obligación> desde aquí", la lista de movimientos del bolsillo (al tocar uno se edita) y el formulario de editar, archivar o eliminar.

**Movimientos nuevos** `pocket_in` ("A bolsillo") y `pocket_out` ("Desde bolsillo"):
- Meter: sale de la cuenta y entra al bolsillo.
- Sacar: vuelve del bolsillo a la cuenta.
- Pagar: es un `pocket_out` con el concepto de la obligación. Baja el bolsillo pero no el saldo libre, y no se cuenta como gasto nuevo, porque la compra con tarjeta ya se había registrado como gasto. Si la obligación es un gasto fijo (por ejemplo ICETEX), además queda marcada como pagada ese mes en Mi plan.

**Designar en un toque:**
- En el detalle de un gasto aparece el botón "Designar $X a un bolsillo". Abre la lista de bolsillos con uno marcado como "Sugerido" (el de la tarjeta del gasto, o el que se llama como la obligación). Al tocar uno se crea el `pocket_in` por el mismo monto.
- En el formulario de un gasto nuevo hay chips "Designar el mismo valor a un bolsillo": al guardar se crean el gasto y el traslado.

**Saldo libre y disponible del mes** (`lib/finance.ts`):
- `freeBalance` = ingresos − gastos en efectivo/débito − (pocket_in − pocket_out). Las compras con tarjeta no cuentan porque no salen de la cuenta.
- `monthAvailable`, usado en Inicio y en Mi plan: el disponible ahora también resta lo que se pasa en el mes a bolsillos **sin** obligación vinculada (por ejemplo "ahorros"). Lo que va a bolsillos vinculados (TC, ICETEX) no se resta otra vez, porque esa cuota o gasto fijo ya está restado en el plan. Así no se cuenta doble.
- En Inicio aparece una sección "Bolsillos" con los avisos "Mueve $X a …" del mes actual.

**Sugerencias** (`lib/pockets.ts`):
- Cuota de tarjeta: reutiliza `cardPaymentsForMonth`, la misma función con la que Mi plan calcula las cuotas. La obligación es la suma de las cuotas de ese mes, es decir, el mínimo en pesos. Toma el siguiente día de pago que sea hoy o después. Si los pagos en pesos hechos desde el bolsillo en ese ciclo ya cubren la cuota, pasa al mes siguiente. Aparte muestra el prepago opcional de las cuotas futuras a 0%, sin contarlo como faltante.
- Gasto fijo: reutiliza `listRecurring`. Toma el día del recurrente o, si no tiene día, el último del mes. Si ya está marcado como pagado, pasa al mes siguiente. Para un bolsillo vinculado, un fijo sin marcar cuyo día ya pasó aparece como "vencido".
- Lo que falta mover = máx(0, lo que queda por pagar − saldo del bolsillo).

**Datos semilla** (migración 2→3, fecha 2026-11-27, concepto "Saldo inicial"):
- Bolsillo "TC" con $3.050.740 y sin meta. Si existe una tarjeta activa con "master" en el nombre, el bolsillo queda vinculado a ella.
- Bolsillo "ahorros" con $1.051.000 y meta de $20.000.000.

Si se restaura una copia del servidor anterior a los bolsillos (sin la tabla `pockets`), estos saldos iniciales se vuelven a sembrar.

**Servidor:** `tables.ts` agrega la tabla `pockets` y la columna `movements.pocket_id`. La migración existente (`CREATE TABLE IF NOT EXISTS` + `ADD COLUMN IF NOT EXISTS`) las crea sola. `/sync/push` no cambió: el teléfono sigue mandando la foto completa y el servidor reemplaza sus datos. Tampoco se tocaron las rutas de inbox ni la bandeja. El enum `tipo` de la herramienta de IA ahora incluye los dos tipos nuevos, para que no los confunda con gastos.

## Decisión de diseño a revisar

Para que la apertura ("Saldo inicial") y los pagos desde un bolsillo no alteren el saldo libre, hacía falta distinguirlos de los traslados normales. Con la fórmula tal cual, sembrar $4,1 M de apertura habría dejado el saldo libre en negativo, y pagar la tarjeta desde TC lo habría subido. Para no agregar columnas fuera del diseño pedido, **reutilicé `movements.settled` en los movimientos de bolsillo**: `settled = 1` significa que la contraparte es externa a la cuenta (apertura o pago de una obligación) y esos movimientos no entran en el saldo libre. Está documentado en `types.ts` y en `schema.ts`. Si prefieres una columna propia (por ejemplo `pocket_external`), el cambio es pequeño: `repo.ts`, `pocket-move.tsx`, `schema.ts` y la lista de columnas de sync.

Otros cambios para tener en cuenta:
- En `lib/sync.ts` cambió el orden de las tablas: `recurring` → `recurring_marks` → `pockets` → `movements`. Restaurar inserta en ese orden con las llaves foráneas activas, y `pockets` apunta a `recurring` y a `cards`.
- Eliminar un bolsillo borra también sus movimientos. Archivarlo los conserva.

## Archivos

Nuevos:
- `app/src/app/(tabs)/bolsillos.tsx`: la pestaña.
- `app/src/app/bolsillo/[id].tsx`: el detalle.
- `app/src/components/pocket-card.tsx`: saldo, meta, obligación y sugerencia.
- `app/src/components/pocket-form.tsx`: crear, editar, archivar y eliminar.
- `app/src/components/pocket-move.tsx`: meter, sacar o pagar, y editar un movimiento de bolsillo.
- `app/src/components/designate-sheet.tsx`: designar en un toque y elegir el bolsillo sugerido.
- `app/src/lib/pockets.ts`: obligaciones, vencimientos y sugerencias.

Modificados:
- `app/src/db/schema.ts`: DB_VERSION 3 (luego 4: `usd_due` y `usd_rate`), migración y `seedPockets`.
- `app/src/db/types.ts`: tipos nuevos, etiquetas y el tipo `Pocket`.
- `app/src/db/repo.ts`: consultas de bolsillos, `accountTotals`, `monthTotals` con los netos de bolsillo y el filtro `pocketId`.
- `app/src/lib/finance.ts`: `freeBalance` y `monthAvailable`.
- `app/src/lib/sync.ts`: tablas y columnas nuevas, orden y re-siembra al restaurar.
- `app/src/app/(tabs)/_layout.tsx` y `app/src/app/_layout.tsx`: rutas.
- `app/src/app/(tabs)/index.tsx` y `app/src/app/(tabs)/plan.tsx`: disponible y avisos.
- `app/src/app/(tabs)/historial.tsx`: filtros "A bolsillo" y "Desde bolsillo".
- `app/src/app/movimiento/[id].tsx`: botón Designar y edición de movimientos de bolsillo.
- `app/src/components/movement-form.tsx`: chips de Designar.
- `app/src/components/movement-row.tsx`: cómo se ven los movimientos de bolsillo.
- `server/src/tables.ts` y `server/src/ai/tools.ts`.

## Verificación

Ejecutado, todo sin errores:
- `app/`: `npm install`, `npx tsc --noEmit` y `npx expo lint`.
- `server/`: `npm install` y `npm run build`.

Re-ejecutado tras la corrección (27 nov 2026), todo sin errores: `npm install`, `npx tsc --noEmit` y `npx expo lint` en `app/`; `npm install` y `npm run build` en `server/`.

Prueba de lógica con SQLite real (`node:sqlite` de Node 22), fuera del repo, en `/tmp/bolsillos-test/`. Se corre con `node --import ./register.mjs test.mts`. La versión anterior, con los datos equivocados, quedó guardada como `test.v1-c02fe55.mts.bak`. La prueba:
1. Crea una base v2 con el `schema.ts` del commit anterior y la MasterCard (corte 15, pago día 2, E.A. 0) con los datos reales: nevera $2.783.831 del 23 oct a 3 cuotas con cuota fija de $927.944, Bourbon Street por $1.070.850 y otros cargos por $1.051.612, más ICETEX de $1.107.428 el día 5, un ingreso y un gasto. `cardPaymentsForMonth` da: dic **$3.050.406**, ene **$927.944**, feb **$927.943** y mar $0.
2. Migra de v2 a v4 y verifica la siembra: TC con $3.050.740, vinculado a la MasterCard; ahorros con $1.051.000 y meta de $20 M; `usd_due` y `usd_rate` en NULL. La apertura no mueve el saldo libre.
3. Con hoy = 2026-11-27, el TC vence el 2026-12-02 (en 5 días). La obligación es **$3.050.406**, la sugerencia es **mover $0 (cubierto, sobran $334)** y no hay aviso. El prepago opcional es **$1.855.887**, y obligación + prepago = $4.906.293, el pago total del extracto.
4. USD: con TC en USD 148 y TRM 3631, `usdPending` da USD 148 ≈ **$537.388**, y lo que falta mover sigue en $0. En ahorros, que no tiene tarjeta, los campos USD no se guardan.
5. Pagar USD desde ahorros ($537.388, "Pago USD …") baja ahorros, no cambia el saldo libre, limpia `usd_due` y conserva la TRM. Un "Pago USD" hecho desde TC no cuenta como abono a las cuotas en pesos.
6. Pagar diciembre ($3.050.406) desde TC deja el bolsillo en $334 y no cambia el saldo libre. La sugerencia pasa a **enero: obligación $927.944**, mover $927.610 (la cuota menos los $334 que sobraron) y prepago $927.943. Después de meter y pagar enero, la siguiente es **febrero: $927.943**, sin prepago.
7. ICETEX: sin bolsillo aparece como obligación del 2026-12-05. Con bolsillo y noviembre pagado, la sugerencia es mover $1.107.428, y pagarlo desde el bolsillo lo marca pagado en el plan. Meter a un bolsillo baja el saldo libre y no es gasto; sacar de ahorros lo sube.
8. `PRAGMA foreign_key_check` queda limpio, y borrar un bolsillo borra sus movimientos.

Salida:
```
Calendario COP: dic 3.050.406 · ene 927.944 · feb 927.943
TC dic: obligación 3050406 · mover 0 · prepago opcional 1855887 · sobran 334
TC tras pagar dic: 2027-01 obligación 927944 · mover 927610 · prepago 927943
TC tras pagar ene: 2027-02 obligación 927943 · mover 927943
OK: todas las verificaciones pasaron
```

## Sin verificar

- **La app en un dispositivo o emulador**: no se abrió ninguna pantalla. Hay que revisar a mano la pestaña nueva (ahora son 7 pestañas y las etiquetas pueden quedar apretadas), las hojas y la navegación.
- **`/sync/push` y `/sync/pull` contra Postgres**: en el VPS no hay un Postgres desechable y no toqué el desplegado. Solo se verificó que compila. Al desplegar, la migración del servidor crea `pockets` y `movements.pocket_id`.
- **`restoreFromServer`** con una copia que ya tenga bolsillos: depende de `expo-file-system` y no se pudo probar en Node. El orden de las tablas se revisó a mano.
- **USD, alcance acotado:** la app no calcula intereses en USD, el mínimo de USD $5 ni la TRM del día. `usd_due` y `usd_rate` se escriben a mano y solo se muestran. El botón "Pagar USD" no se probó en pantalla; la lógica de repo sí se probó (punto 5 de la prueba).
- **El prepago a 0% depende de cómo esté la tarjeta en el celular:** necesita E.A. 0 y la nevera a 3 cuotas con cuota fija de $927.944 (ver la corrección arriba). No revisé los datos reales del teléfono.
- **El vínculo automático de TC con la MasterCard** depende de que en el celular la tarjeta tenga "master" en el nombre. Si no, se puede vincular desde Editar bolsillo.
