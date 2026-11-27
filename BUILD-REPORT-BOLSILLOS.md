# Bolsillos: reporte de construcción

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
- Cuota de tarjeta: reutiliza `cardPaymentsForMonth`, la misma función con la que Mi plan calcula las cuotas. Toma el siguiente día de pago que sea hoy o después. Si los pagos hechos desde el bolsillo en ese ciclo ya cubren la cuota, pasa al mes siguiente.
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
- `app/src/db/schema.ts`: DB_VERSION 3, migración y `seedPockets`.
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

Prueba de lógica con SQLite real (`node:sqlite` de Node 22), fuera del repo, en `/tmp/bolsillos-test/`. Se corre con `node --import ./register.mjs test.mts`. La prueba:
1. Crea una base v2 con el `schema.ts` del commit anterior: una tarjeta MasterCard con pago el día 2, cuotas de diciembre por $4.906.293, ICETEX de $1.107.428 el día 5, un ingreso y un gasto.
2. Migra a v3 y verifica la siembra: TC con $3.050.740, vinculado a la MasterCard; ahorros con $1.051.000 y meta de $20 M; fecha y concepto correctos. Verifica también que la apertura no mueve el saldo libre.
3. Con hoy = 2026-11-27, el TC vence el 2026-12-02, faltan 5 días y la sugerencia es **mover $1.855.553**, con aviso urgente. Este es el faltante real del pago total en pesos.
4. Con ICETEX vinculado y noviembre pagado, vence el 2026-12-05 y la sugerencia es mover $1.107.428.
5. Pasar plata a TC baja el saldo libre y no cuenta como gasto; sacar de ahorros lo sube. Pagar la tarjeta desde TC baja el bolsillo pero no el saldo libre, y la obligación pasa a enero. Pagar ICETEX desde su bolsillo lo marca pagado en el plan.
6. `PRAGMA foreign_key_check` queda limpio, y borrar un bolsillo borra sus movimientos.

## Sin verificar

- **La app en un dispositivo o emulador**: no se abrió ninguna pantalla. Hay que revisar a mano la pestaña nueva (ahora son 7 pestañas y las etiquetas pueden quedar apretadas), las hojas y la navegación.
- **`/sync/push` y `/sync/pull` contra Postgres**: en el VPS no hay un Postgres desechable y no toqué el desplegado. Solo se verificó que compila. Al desplegar, la migración del servidor crea `pockets` y `movements.pocket_id`.
- **`restoreFromServer`** con una copia que ya tenga bolsillos: depende de `expo-file-system` y no se pudo probar en Node. El orden de las tablas se revisó a mano.
- **La parte en USD de la tarjeta** (USD $191 del pago total, USD $5 del mínimo): la app no maneja USD ni el pago mínimo, así que las sugerencias solo cubren las cuotas en pesos que calcula el plan.
- **El vínculo automático de TC con la MasterCard** depende de que en el celular la tarjeta tenga "master" en el nombre. Si no, se puede vincular desde Editar bolsillo.
