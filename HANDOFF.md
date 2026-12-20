# Mis Cuentas: documento de traspaso (handoff)

Contexto completo del proyecto para que otra persona o IA pueda continuarlo sin leer todo el historial.
Última actualización: 2026-11-17 · versión de la app **1.0.3** (versionCode 4).

---

## 1. Qué es

App Android **personal** (un solo usuario: David, en Colombia, moneda **COP sin decimales**) para llevar las finanzas:
registrar gastos e ingresos en un **chat de texto libre**, ver un dashboard, planear el mes (ingresos, gastos fijos como
ICETEX, ahorro), controlar **tarjetas de crédito a cuotas**, saber **quién le debe y a quién debe**, y preguntarle a una
**IA** sobre sus datos. El servidor también detecta movimientos solos: **correo** (IMAP), **notificaciones/SMS del banco**
y **extractos en PDF**. Todo lo detectado pasa por una bandeja de **aprobación manual**.

- Repo: https://github.com/solanoed/gastos-app (monorepo: `app/` + `server/`)
- API pública: `https://157-137-202-209.sslip.io` (Caddy + Let's Encrypt)
- Expo: cuenta `letreveux`, proyecto `@letreveux/mis-cuentas` (projectId `efe92f44-8d4d-4de0-9e7b-a96a295940fc`)
- Paquete Android: `com.davidsolano.miscuentas`

### Preferencias del usuario (importante)
- Habla **español**; toda la UI, los mensajes y los comentarios del código están en español.
- No es necesario pedir permiso para cambios de código normales. Sí hay que **confirmar antes** de cosas irreversibles o
  que expongan algo (abrir puertos, borrar datos del servidor, tocar otros proyectos de la VPS).
- Borradores para copiar y pegar: siempre en bloque de código.

---

## 2. Arquitectura

```
[Celular Android: app Expo]  ── SQLite local (fuente de verdad, funciona offline)
        │  HTTPS + JWT
        ▼
[VPS Oracle (ARM, Ubuntu 20.04) · alias ssh "maquinola"]
   cuentas_caddy  :443  → reverse proxy (compartido con otros proyectos, ver §8)
   cuentas_api    127.0.0.1:3100  Fastify + TypeScript
   cuentas_db     Postgres 17 (solo red interna de Docker)
        │
        ├─ NVIDIA NIM (API compatible con OpenAI): IA del chat, extracción de correos/notificaciones/extractos
        └─ Gmail por IMAP (solo lectura)
```

- **Offline-first:** la app escribe en SQLite y sincroniza con el servidor en segundo plano.
- **Sincronización tipo "foto completa":** el celular sube *todas* sus tablas y el servidor reemplaza los datos del usuario
  (§5). Con un usuario y un celular es simple y no hay conflictos. **Limitación:** dos celulares a la vez se pisarían.
- La IA nunca recibe la base completa: usa **herramientas (function calling)** que consultan Postgres (§6).

---

## 3. App (`app/`)

**Stack:** Expo SDK **58**, React Native 0.88, React 19.3, TypeScript ~6, Expo Router (rutas en `src/app/`),
React Compiler activado, `expo-sqlite`, `expo-secure-store`, `expo-local-authentication`, `expo-image-picker`,
`expo-file-system` (API nueva con clases `File`/`Directory`/`Paths`), `expo-contacts` (API de clases `Contact.presentPicker()`),
`expo-document-picker`, `@expo/vector-icons` (MaterialCommunityIcons). Más un **módulo nativo propio** en
`app/modules/bank-notifications` (Kotlin).

> `app/AGENTS.md`: Expo cambia en cada SDK; consultar `https://docs.expo.dev/versions/v58.0.0/` antes de usar una API de
> Expo. Instalar paquetes con `npx expo install`, nunca con `npm i` directo.

### Navegación
- Pestañas (`src/app/(tabs)/`): **Inicio** (`index`), **Chat**, **Historial**, **Mi plan** (`plan`), **Personas**, **Tarjetas**.
  Se usan las pestañas JS (`expo-router/js-tabs`), no las NativeTabs de la plantilla.
- Pantallas de pila: `categorias`, `calculadora`, `ajustes`, `bandeja` (Por aprobar), `persona/[id]`, `tarjeta/[id]`, `movimiento/[id]`.
- Raíz (`src/app/_layout.tsx`): `SQLiteProvider(onInit=migrate)` → `DataVersionProvider` → `AuthGate` (login) → `LockGate` (huella) → `Stack`.

### Pantallas y funciones
| Pantalla | Qué hace |
|---|---|
| **Inicio** | "Te queda este mes" (ingresos − fijos − ahorro − cuotas de tarjeta − gasto del día a día), gasto diario sugerido, tiles, pendientes por pagar (fijos sin marcar y pago de cada tarjeta), gasto por categoría con presupuesto, barras de los últimos 6 meses, metas de ahorro y resumen de deudas. Header: 📥 bandeja (con contador), calculadora, categorías, ajustes. |
| **Chat** | Registro en texto libre (§3.1). Chips con las categorías más usadas y accesos directos (Tarjeta, Me deben, Debo, Ingreso, Por aprobar). Cada confirmación muestra el ícono de su categoría y tiene **Editar** y **Deshacer**. Las preguntas van a la IA del servidor (sin sesión hay respuestas locales en `lib/answers.ts`). El clip 📎 permite adjuntar fotos o **subir el extracto bancario en PDF** (§7.3). |
| **Historial** | Movimientos agrupados por día, filtros por mes, tipo y categoría, búsqueda y FAB "+". Cada fila muestra un chip con el color de la tarjeta (y las cuotas) y luego el concepto. |
| **Mi plan** | Recurrentes del mes: Ingresos, Gastos fijos y Ahorro/metas (meta y ahorrado inicial), cada uno con check de pagado/recibido por mes. Presupuesto por categoría. |
| **Personas** | Saldo por persona (+ me debe / − le debo), alta manual o **desde contactos**. El detalle permite registrar "Me debe" o "Le debo", **saldar todo**, **cobrar por WhatsApp** (`wa.me`, agrega 57 a celulares de 10 dígitos) y editar el celular. |
| **Tarjetas** | Cupo usado y disponible, pago del mes y proyección de 6 meses. El detalle muestra las compras activas y pagadas con su tabla de amortización, permite editar y archivar la tarjeta. |
| **Calculadora** | Simulador de cuotas (tasa E.A. manual o de una tarjeta, comparación 1/3/6/12/24/36) y calculadora de expresiones. |
| **Categorías** | Crear y editar (nombre, color, ícono, "palabras para el chat" = alias, presupuesto) y ocultar o restaurar. **Ícono:** búsqueda entre los ~7000 MaterialCommunityIcons (con traducción español→inglés) o **PNG propio** (se guarda como `img:<uri>`). |
| **Por aprobar** (`bandeja`) | Lista lo que detectó el servidor (correo, notificaciones). **Aprobar** abre el formulario prellenado; si coincide con un gasto fijo, el botón es "Marcar pagado". **Descartar** lo saca de la lista. También tiene "Revisar correo ahora". |
| **Ajustes** | Cuenta (usuario, servidor, última sincronización y error, Sincronizar, **Restaurar** desde el servidor, cambiar contraseña, cerrar sesión), interruptor de huella y activación del acceso a notificaciones del banco. |

### 3.1 Intérprete del chat (`src/lib/parser.ts`)
Convierte texto en movimiento sin IA. Ejemplos que funcionan:
`uber 15000` · `rappi 32k pizza` · `gases 85.500` · `pague 20 mil de aire` · `tc nu 600k mercado 6 cuotas` ·
`1,5m bancolombia x12 nevera` · `victor y simon me deben 40k cena` (divide en partes iguales) ·
`le debo a simon 10k` · `simon me presto 50k` · `preste 50k a victor para el arriendo` · `ingreso 200k freelance` ·
`= 32k*3 + 15000` (calculadora, `lib/calc.ts`, sin `eval`).
- Montos (`format.ts › parseAmount`): `15.000`, `32k`, `15 mil`, `1,5m`, `2 palos`, `lucas`.
- Categoría por nombre o **alias** (`categories.aliases`). Si no la reconoce, usa "Otros" y lo avisa.
- Tarjeta: palabras `tc/tarjeta/credito` + nombre de la tarjeta; cuotas con `6 cuotas` o `x6`.
- Si falta un dato (monto, persona, tarjeta ambigua), abre el formulario prellenado.
- Preguntas: si el texto tiene `?` o empieza con cuánto/qué/cuál/dame/resumen…, va a la IA.

### 3.2 Finanzas (`src/lib/finance.ts`, copiado en `server/src/ai/finance.ts`)
- E.A. → mensual: `(1+EA)^(1/12) − 1`. Cuota fija (sistema francés). **A 1 cuota no hay interés.**
- `installment_override`: cuota exacta tomada del extracto, que reemplaza la calculada.
- Primer mes de pago: si la compra es en el día de corte o antes, entra en ese corte; el pago es ese mes si
  `pay_day > cut_day`, si no al mes siguiente. Al editar la tasa o las fechas de una tarjeta se recalculan sus compras.
- "Disponible" del mes = ingresos fijos + ingresos extra del chat − fijos − ahorro − cuotas de tarjeta del mes.
  Las compras con tarjeta cuentan en "consumo por categoría" por su valor total, pero **no** en el gasto de bolsillo
  (ese se paga vía cuotas).

### 3.3 Base local (SQLite `cuentas.db`, `src/db/schema.ts`, `DB_VERSION = 2`)
Migraciones con `PRAGMA user_version`. Tablas:
`settings(key,value)` · `categories(id,uid,name,icon,color,kind expense|income,aliases,budget,sort,archived)` ·
`people(id,uid,name UNIQUE NOCASE,phone,photo)` · `cards(id,uid,name,credit_limit,ea_rate,cut_day,pay_day,color,archived)` ·
`card_purchases(id,uid,card_id,description,amount,installments,monthly_rate,installment_override,purchase_date,first_payment_month,category_id)` ·
`movements(id,uid,type expense|income|lent|borrowed,amount,category_id,concept,person_id,date,settled,settled_at,card_purchase_id,created_at,updated_at)` ·
`attachments(id,uid,movement_id,uri)` · `recurring(id,uid,kind income|fixed|saving,name,amount,day,goal,saved_initial,active,sort)` ·
`recurring_marks(recurring_id,month,paid,amount)` · `chat_messages(id,role,text,movement_id)`.
- Una compra con tarjeta = un `movement` con `card_purchase_id`. Borrar el movimiento borra la compra (FK en cascada; ojo con el orden al quitar la tarjeta de un movimiento: ver `updateMovement`).
- Fechas como texto local `YYYY-MM-DD`; meses `YYYY-MM`.
- Fotos e íconos propios se copian a `Paths.document/adjuntos` y `Paths.document/iconos` con nombre `<uuid>.<ext>`.
- Categorías iniciales: Uber, Rappi, Mercado, Restaurantes, Gas, Luz, Agua, Aire, Transporte, Salud, Entretenimiento, Ropa, Hogar, Otros, Salario, Freelance, Otros ingresos.

### 3.4 Patrones del código
- `src/db/repo.ts`: todas las consultas. `src/hooks/use-data.tsx`: `useData(loader, deps)` recarga al enfocar y cuando
  algo llama `bump()`. **Cada escritura debe llamar `bump()`**, que además programa una sincronización (`scheduleSync`).
- UI propia en `src/components/ui.tsx` (Txt, Card, Button, Chip, Sheet, Segmented, Icon, IconCircle, Avatar, StatTile…).
  Colores en `src/constants/theme.ts` (claro/oscuro).
- Teclado: Android edge-to-edge rompe `KeyboardAvoidingView`. Se usa `hooks/use-keyboard.ts` (`useKeyboardOverlap`, que
  devuelve un callback ref `attach` + `overlap` como paddingBottom). Hay que **desestructurarlo**
  (`const { attach: keyboardRef, overlap } = …`), porque si no, el lint de React Compiler lo trata como ref leído en render.
- Formulario único de movimientos: `components/movement-form.tsx` (tipo, valor, categoría, persona + contactos,
  concepto, fecha, efectivo o tarjeta con cuotas y preview de la cuota, fotos).
- Sesión: `lib/api.ts` (token JWT, usuario y servidor en SecureStore; `api()` agrega el Bearer; un 401 cierra la sesión).
- `lib/sync.ts`: `syncNow`, `scheduleSync`, `restoreFromServer` (reescribe las rutas de fotos e íconos y los descarga).
- Huella: `LockGate` pide huella al abrir y tras más de 60 s en segundo plano (si `settings.lock_enabled = '1'`).
  `markAuthenticated()` evita pedirla otra vez justo después del login.

---

## 4. Servidor (`server/`)

**Stack:** Node 22, Fastify 5, `@fastify/jwt` (expira a 180 días), `@fastify/multipart`, `@fastify/rate-limit`,
`pg`, `bcryptjs`, `zod`, `imapflow` + `mailparser`, `pdfjs-dist`. ESM (`"type": "module"`, imports con `.js`).

### Endpoints
| Método | Ruta | Uso |
|---|---|---|
| GET | `/`, `/health` | Ping |
| POST | `/auth/login` | `{username,password}` → `{token,username}` (5/min) |
| GET | `/auth/me` | Usuario actual |
| POST | `/auth/password` | `{current,next}` (mínimo 8 caracteres) |
| POST | `/sync/push` | `{schema_version, tables:{…}}` reemplaza todos los datos del usuario y guarda el snapshot |
| GET | `/sync/pull` | Snapshot para restaurar |
| GET | `/files` | Nombres de archivos ya subidos |
| PUT/GET | `/files/:name` | Subir o bajar una foto o ícono (`<uuid>.<ext>`, multipart) |
| POST | `/ai/chat` | `{messages:[{role,content}]}` → `{text, tools}` (20/min) |
| GET | `/inbox?status=pending`, `/inbox/count` | Bandeja "Por aprobar" |
| POST | `/inbox/:id/decide` | `{status: approved\|rejected}` |
| POST | `/inbox/scan` | Revisar el correo ya |
| POST | `/inbox/notifications` | Lote de notificaciones o SMS capturados en el celular → IA → bandeja |
| POST | `/statements` | Subir un PDF (multipart, campo `password` opcional) → procesa en segundo plano |
| GET | `/statements/:id`, `/statements/pending` | Estado y resultado del extracto |
| POST | `/statements/:id/done` | Marcar aplicado o descartado |

### Postgres
- `users`, `sync_state(snapshot jsonb)`, y las **tablas espejo** de la app definidas en `src/tables.ts`
  (mismas columnas, PK `(user_id, id)`); `migrate()` las crea o altera solas al arrancar.
- `inbox_items` (detectados: source email|notification, kind gasto|ingreso|pago_fijo|factura_por_pagar|otro, amount,
  merchant, concept, date, due_date, card_last4, suggested_category, matched_recurring, status pending|approved|rejected).
- `mail_state(last_uid, uidvalidity)`, `statements(meta, items, checks jsonb, status processing|pending|error|applied|discarded)`.
- Crear o cambiar un usuario: `docker exec cuentas_api node dist/scripts/create-user.js <usuario> <contraseña>`.

---

## 5. Sincronización (detalle)
1. Cada `bump()` programa `syncNow` a los 4 s; también al volver la app a primer plano y antes de cada pregunta a la IA.
2. `syncNow` lee todas las tablas (columnas iguales a `server/src/tables.ts`), hace `POST /sync/push` y luego sube con
   `PUT /files/:name` las fotos o íconos que el servidor no tenga.
3. Login en un celular vacío con datos en el servidor → ofrece **Restaurar** (`restoreFromServer`).
4. **Si se agrega una columna sincronizable:** actualizar `app/src/lib/sync.ts › TABLES` **y** `server/src/tables.ts`,
   subir `DB_VERSION` y escribir la migración local.

---

## 6. IA
- Proveedor configurable por env: `AI_BASE_URL` (por defecto NVIDIA NIM `https://integrate.api.nvidia.com/v1`),
  `AI_MODEL=nvidia/nemotron-3.5-lightning-30b-a3b`, `AI_FALLBACK_MODEL=openai/gpt-oss-20b`. Ambos se probaron con
  function calling (el de NVIDIA responde en unos 3 s). `kimi-k2.6` y `nemotron-3-super` fallaron en la prueba.
- `server/src/ai/chat.ts`: system prompt en español con la fecha de hoy y reglas (usar siempre las herramientas, texto
  plano, montos completos), bucle de hasta 6 pasos, limpieza de `<think>` y de markdown.
- Herramientas (`server/src/ai/tools.ts`): `resumen_mes`, `gastos_por_categoria`, `gastos_por_mes`,
  `buscar_movimientos`, `deudas`, `tarjetas`, `simular_compra`, `categorias`, `por_aprobar`.
- JSON estructurado para extracción: `server/src/ai/json.ts` (`completeJson`, `toAmount`).

---

## 7. Detección automática (todo termina en "Por aprobar")
### 7.1 Correo (`server/src/mail/`)
- Gmail por IMAP con **contraseña de aplicación**, solo lectura (BODY.PEEK). Revisa cada `MAIL_POLL_MINUTES` (10).
  La primera vez cubre 30 días; después, desde el último UID.
- Prefiltro por dominio financiero (bancolombia, nu, davivienda, icetex, movistar, tigo…) o por asunto
  (compra|pago|recaudo|factura…), excluyendo promociones. Máximo 40 llamadas a la IA por vuelta.
- `extract.ts` → JSON (`es_movimiento, tipo, monto, comercio, concepto, fecha, vence, tarjeta_ultimos4,
  categoria_sugerida, gasto_fijo_relacionado`). `inbox/store.ts › saveDetected` evita duplicados:
  **mismo monto con ±2 días de diferencia = mismo movimiento** (cubre correo + notificación o confirmación + recibo).
- Lo encontrado en la primera revisión: Avianca, Financar y factura de Movistar. Los "Recaudo ICETEX" no se detectaron
  (pendiente de revisar si traen monto).

### 7.2 Notificaciones y SMS del banco (`app/modules/bank-notifications`, solo APK Android)
- `NotificationListenerService` en Kotlin: guarda los avisos con monto de **Bancolombia** (`com.todo1.mobile`),
  **Nequi**, **Daviplata** y SMS bancarios (apps de mensajes de Google/Samsung/AOSP, filtradas por regex de banco).
- `src/lib/bank-notifications.ts` (`requireOptionalNativeModule`, así no falla en Expo Go): `flushBankNotifications()`
  los manda en lotes a `/inbox/notifications`. El acceso se activa en Ajustes → abre la configuración de Android.

### 7.3 Extractos en PDF
- Chat → 📎 → PDF (con contraseña si la tiene). El servidor extrae el texto con pdf.js (`statements/pdf.ts`) y responde
  422 si falta la contraseña o si el PDF es escaneado. El procesamiento con IA es en segundo plano y por fragmentos
  (`statements/extract.ts`). **El PDF no se guarda.**
- `components/statement-review.tsx`: cruza cada fila con lo ya registrado (mismo monto, ±3 días), muestra si cuadra con
  los saldos o totales del banco y deja elegir categoría y medio de pago antes de agregar.

---

## 8. Infraestructura y despliegue
- VPS: Oracle Cloud free tier, ARM (aarch64), 2 OCPU / 12 GB, Ubuntu 20.04, `docker-compose` **1.25** (sintaxis v1,
  compose file 3.7). Acceso: `ssh maquinola` (usuario `ubuntu`, llave `~/.ssh/oracle_vps`).
- Proyecto en `~/mis-cuentas`. Secretos en `~/mis-cuentas/.env` (permiso 600): `POSTGRES_PASSWORD`, `JWT_SECRET`,
  `AI_API_KEY`, `AI_MODEL`, `AI_FALLBACK_MODEL`, `IMAP_EMAIL_ADDRESS`, `IMAP_APP_PASSWORD`, `MAIL_APP_USER=david`,
  `MAIL_POLL_MINUTES`. **Nunca** ponerlos en el repo ni en la app.
- Firewall: el 443 está abierto en la Security List de OCI y en `/etc/iptables/rules.v4`
  (respaldo `rules.v4.bak-miscuentas`). El 80 y el 8000 son de **otro proyecto (companion)**.
- **Otros proyectos en la misma VPS, no tocar:** `companion_*` (scraper de facturas, puertos 80/8000), `mc_islas` y `mc_ia`
  (Minecraft), `proyector_tunnel` y `proyector_home`.
- ⚠️ **El `Caddyfile` del servidor es compartido** y tiene más sitios que el del repo (tunel., proyector., home., mc.).
  **Al desplegar no sobrescribirlo con el del repo.** Caddy solo escucha en 443 (`http_port 8088`) y saca los
  certificados por TLS-ALPN porque el 80 está ocupado.
- Desplegar el API (desde `server/`):
  ```
  tar --exclude=node_modules --exclude=dist --exclude=.env --exclude=Caddyfile -czf /tmp/server.tgz .
  scp /tmp/server.tgz maquinola:/tmp/ && ssh maquinola 'cd ~/mis-cuentas && tar -xzf /tmp/server.tgz && sudo docker-compose up -d --build api'
  ```
- Logs: `ssh maquinola 'sudo docker logs --tail 50 cuentas_api'`. SQL: `sudo docker exec cuentas_db psql -U cuentas -d cuentas`.

---

## 9. Compilar y probar la app
```
cd app
npx expo start -c                 # Expo Go (sin módulo de notificaciones)
npx tsc --noEmit && npx expo lint # obligatorio antes de dar algo por terminado
npx expo-doctor
npx eas-cli@latest build -p android --profile preview --non-interactive --no-wait   # APK en la nube
npx eas-cli@latest build:view <id> --json                                           # estado y URL del .apk
```
- Antes de cada APK subir `expo.version` y `expo.android.versionCode` en `app/app.json`. El keystore está en EAS
  (remoto); los APK se instalan uno encima del otro sin perder datos.
- Las rutas tipadas (`.expo/types/router.d.ts`) se regeneran al correr el dev server. Si `tsc` dice que una ruta nueva no
  existe: `CI=1 timeout 60 npx expo start --port 8099` y volver a correr `tsc`.
- Node local 22.11 (Expo pide ≥ 22.13: salen advertencias, pero funciona).
- Java local 25 (demasiado nuevo para Gradle) y sin Android SDK, por eso se compila en EAS. `adb` está en `Downloads/platform-tools`.
- Web: `metro.config.js` agrega `.wasm` y headers COOP/COEP (necesarios para expo-sqlite en web). `web.output = "single"`.

---

## 10. Pendientes e ideas
- Revisar por qué los correos "Recaudo ICETEX" no se detectan.
- Ampliar los bancos del listener de notificaciones (Nu, Davivienda app, Falabella, Lulo…) según lo que use el usuario.
- Recordatorios y notificaciones locales (pago de ICETEX, corte y pago de tarjetas, cobros pendientes).
- Leer facturas desde una **foto** (hay un modelo de visión disponible en NIM: `nvidia/nemotron-3.5-super-vl-120b-a12b`).
- Exportar a Excel o CSV.
- Sincronización real por cambios (por `updated_at` y borrados lógicos) si algún día hay más de un dispositivo.
- Rotar el token de NVIDIA (se compartió por chat) y actualizar `AI_API_KEY` en el `.env` del servidor.
