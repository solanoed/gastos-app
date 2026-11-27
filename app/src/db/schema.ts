import type { SQLiteDatabase } from 'expo-sqlite';

import { nowStamp } from '@/lib/format';
import { uid } from '@/lib/uid';

export const DB_VERSION = 5;

export async function migrate(db: SQLiteDatabase) {
  await db.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = row?.user_version ?? 0;
  if (version >= DB_VERSION) return;

  if (version === 0) {
    // `uid` en cada tabla sincronizable: lo usará el servidor en la fase 2.
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY NOT NULL,
        value TEXT
      );

      CREATE TABLE IF NOT EXISTS categories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uid TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        icon TEXT NOT NULL,
        color TEXT NOT NULL,
        kind TEXT NOT NULL DEFAULT 'expense',
        aliases TEXT NOT NULL DEFAULT '',
        budget INTEGER,
        sort INTEGER NOT NULL DEFAULT 0,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS people (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uid TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL UNIQUE COLLATE NOCASE,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS cards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uid TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        credit_limit INTEGER NOT NULL DEFAULT 0,
        ea_rate REAL NOT NULL DEFAULT 0,
        cut_day INTEGER NOT NULL DEFAULT 30,
        pay_day INTEGER NOT NULL DEFAULT 15,
        color TEXT NOT NULL,
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS card_purchases (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uid TEXT NOT NULL UNIQUE,
        card_id INTEGER NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
        description TEXT NOT NULL DEFAULT '',
        amount INTEGER NOT NULL,
        installments INTEGER NOT NULL DEFAULT 1,
        monthly_rate REAL NOT NULL DEFAULT 0,
        installment_override INTEGER,
        purchase_date TEXT NOT NULL,
        first_payment_month TEXT NOT NULL,
        category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS movements (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uid TEXT NOT NULL UNIQUE,
        type TEXT NOT NULL DEFAULT 'expense',
        amount INTEGER NOT NULL,
        category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
        concept TEXT NOT NULL DEFAULT '',
        person_id INTEGER REFERENCES people(id) ON DELETE SET NULL,
        date TEXT NOT NULL,
        settled INTEGER NOT NULL DEFAULT 0,
        settled_at TEXT,
        card_purchase_id INTEGER REFERENCES card_purchases(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_movements_date ON movements(date);
      CREATE INDEX IF NOT EXISTS idx_movements_category ON movements(category_id);

      CREATE TABLE IF NOT EXISTS attachments (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uid TEXT NOT NULL UNIQUE,
        movement_id INTEGER NOT NULL REFERENCES movements(id) ON DELETE CASCADE,
        uri TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS recurring (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uid TEXT NOT NULL UNIQUE,
        kind TEXT NOT NULL,
        name TEXT NOT NULL,
        amount INTEGER NOT NULL,
        day INTEGER,
        category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
        goal INTEGER,
        saved_initial INTEGER NOT NULL DEFAULT 0,
        active INTEGER NOT NULL DEFAULT 1,
        sort INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS recurring_marks (
        recurring_id INTEGER NOT NULL REFERENCES recurring(id) ON DELETE CASCADE,
        month TEXT NOT NULL,
        paid INTEGER NOT NULL DEFAULT 1,
        amount INTEGER NOT NULL,
        PRIMARY KEY (recurring_id, month)
      );

      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        movement_id INTEGER REFERENCES movements(id) ON DELETE SET NULL,
        created_at TEXT NOT NULL
      );
    `);
    await seedCategories(db);
    version = 1;
  }

  if (version === 1) {
    // Personas enlazadas a contactos del celular.
    await db.execAsync(`
      ALTER TABLE people ADD COLUMN phone TEXT;
      ALTER TABLE people ADD COLUMN photo TEXT;
    `);
    version = 2;
  }

  if (version === 2) {
    // Bolsillos: el saldo de cada uno sale de sumar sus movimientos (pocket_in / pocket_out).
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS pockets (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        uid TEXT NOT NULL UNIQUE,
        name TEXT NOT NULL,
        goal INTEGER NULL,
        card_id INTEGER NULL REFERENCES cards(id),
        recurring_id INTEGER NULL REFERENCES recurring(id),
        archived INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );
      ALTER TABLE movements ADD COLUMN pocket_id INTEGER NULL REFERENCES pockets(id) ON DELETE SET NULL;
      CREATE INDEX IF NOT EXISTS idx_movements_pocket ON movements(pocket_id);
    `);
    await seedPockets(db);
    version = 3;
  }

  if (version === 3) {
    // Saldo en dólares de la tarjeta (solo para mostrar): USD pendiente y TRM, ambos enteros y opcionales.
    await db.execAsync(`
      ALTER TABLE pockets ADD COLUMN usd_due INTEGER NULL;
      ALTER TABLE pockets ADD COLUMN usd_rate INTEGER NULL;
    `);
    version = 4;
  }

  if (version === 4) {
    // Deudas: vencimiento de lent/borrowed, abonos (income/expense con debt_id) y pagos grupales (partes lent con group_id).
    await db.execAsync(`
      ALTER TABLE movements ADD COLUMN due_date TEXT NULL;
      ALTER TABLE movements ADD COLUMN debt_id INTEGER NULL REFERENCES movements(id) ON DELETE SET NULL;
      ALTER TABLE movements ADD COLUMN group_id INTEGER NULL REFERENCES movements(id) ON DELETE CASCADE;
      CREATE INDEX IF NOT EXISTS idx_movements_debt ON movements(debt_id);
      CREATE INDEX IF NOT EXISTS idx_movements_group ON movements(group_id);
    `);
    await seedDebts(db);
    version = 5;
  }

  await db.execAsync(`PRAGMA user_version = ${DB_VERSION}`);
}

type Seed = [name: string, icon: string, color: string, aliases: string, kind?: 'expense' | 'income'];

const SEED: Seed[] = [
  ['Uber', 'car', '#475569', 'uber,didi,indriver,cabify'],
  ['Rappi', 'moped', '#F97316', 'rappi,ifood,domicilio,domicilios'],
  ['Mercado', 'cart', '#16A34A', 'mercado,super,supermercado,d1,ara,exito,olimpica,carulla,jumbo,mercar'],
  ['Restaurantes', 'silverware-fork-knife', '#E11D48', 'restaurante,almuerzo,comida,cena,desayuno,onces'],
  ['Gas', 'fire', '#D97706', 'gas,gases,vanti'],
  ['Luz', 'lightbulb-on', '#CA8A04', 'luz,energia,enel,epm'],
  ['Agua', 'water', '#0284C7', 'agua,acueducto'],
  ['Aire', 'air-conditioner', '#0891B2', 'aire,aires'],
  ['Transporte', 'bus', '#7C3AED', 'transporte,bus,metro,transmilenio,taxi,gasolina,peaje,parqueadero'],
  ['Salud', 'medical-bag', '#DB2777', 'salud,farmacia,medico,drogueria,medicina'],
  ['Entretenimiento', 'movie-open', '#9333EA', 'cine,netflix,spotify,salida,rumba,entretenimiento'],
  ['Ropa', 'tshirt-crew', '#0D9488', 'ropa,zapatos,tenis'],
  ['Hogar', 'home', '#65A30D', 'hogar,casa,aseo'],
  ['Otros', 'dots-horizontal', '#64748B', 'otros,otro,varios'],
  ['Salario', 'cash', '#15803D', 'salario,sueldo,nomina,quincena', 'income'],
  ['Freelance', 'laptop', '#059669', 'freelance,proyecto,side', 'income'],
  ['Otros ingresos', 'cash-plus', '#0F766E', 'ingreso,ingresos', 'income'],
];

async function seedCategories(db: SQLiteDatabase) {
  const now = nowStamp();
  let sort = 0;
  for (const [name, icon, color, aliases, kind = 'expense'] of SEED) {
    await db.runAsync(
      'INSERT INTO categories (uid, name, icon, color, kind, aliases, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      uid(), name, icon, color, kind, aliases, sort++, now,
    );
  }
}

/** Saldos de los bolsillos en Bancolombia (ahorros *9881) al empezar a usarlos en la app. */
const POCKET_SEED: { name: string; opening: number; goal: number | null; cardLike?: string }[] = [
  { name: 'TC', opening: 3_050_740, goal: null, cardLike: '%master%' },
  { name: 'ahorros', opening: 1_051_000, goal: 20_000_000 },
];
const POCKET_SEED_DATE = '2026-11-27';

export async function seedPockets(db: SQLiteDatabase) {
  const now = nowStamp();
  for (const p of POCKET_SEED) {
    const exists = await db.getFirstAsync<{ id: number }>('SELECT id FROM pockets WHERE name = ? COLLATE NOCASE', p.name);
    if (exists) continue;
    const card = p.cardLike
      ? await db.getFirstAsync<{ id: number }>('SELECT id FROM cards WHERE archived = 0 AND name LIKE ? ORDER BY id LIMIT 1', p.cardLike)
      : null;
    const r = await db.runAsync(
      'INSERT INTO pockets (uid, name, goal, card_id, created_at) VALUES (?, ?, ?, ?, ?)',
      uid(), p.name, p.goal, card?.id ?? null, now,
    );
    // settled = 1: la plata ya estaba en el bolsillo, no sale del saldo libre.
    await db.runAsync(
      `INSERT INTO movements (uid, type, amount, concept, date, settled, settled_at, pocket_id, created_at, updated_at)
       VALUES (?, 'pocket_in', ?, 'Saldo inicial', ?, 1, ?, ?, ?, ?)`,
      uid(), p.opening, POCKET_SEED_DATE, now, r.lastInsertRowId, now, now,
    );
  }
}

/**
 * Préstamos a Ricardo (primo de David) que ya existían al empezar a usar Deudas. La fecha es la del registro en la app
 * (27 nov 2026), no la del préstamo original. El abono de $1.400.000 ya se había recibido: va con `settled = 1`
 * (abono histórico), así que baja la deuda sin sumar al saldo libre ni a los ingresos del mes.
 */
const DEBT_SEED = {
  person: 'Ricardo',
  date: '2026-11-27',
  debts: [
    { amount: 3_700_000, concept: 'Préstamo (registrado el 27 nov 2026)', paid: 0 },
    { amount: 2_800_000, concept: 'Préstamo (registrado el 27 nov 2026)', paid: 1_400_000 },
  ],
};

export async function seedDebts(db: SQLiteDatabase) {
  const existing = await db.getFirstAsync<{ id: number }>('SELECT id FROM people WHERE name = ? COLLATE NOCASE', DEBT_SEED.person);
  if (existing) {
    const has = await db.getFirstAsync<{ n: number }>(
      "SELECT COUNT(*) AS n FROM movements WHERE person_id = ? AND type IN ('lent', 'borrowed')",
      existing.id,
    );
    if (has && has.n > 0) return;
  }
  const now = nowStamp();
  const personId =
    existing?.id ??
    (await db.runAsync('INSERT INTO people (uid, name, created_at) VALUES (?, ?, ?)', uid(), DEBT_SEED.person, now)).lastInsertRowId;
  for (const d of DEBT_SEED.debts) {
    const r = await db.runAsync(
      `INSERT INTO movements (uid, type, amount, concept, person_id, date, created_at, updated_at)
       VALUES (?, 'lent', ?, ?, ?, ?, ?, ?)`,
      uid(), d.amount, d.concept, personId, DEBT_SEED.date, now, now,
    );
    if (d.paid > 0) {
      await db.runAsync(
        `INSERT INTO movements (uid, type, amount, concept, person_id, date, settled, settled_at, debt_id, created_at, updated_at)
         VALUES (?, 'income', ?, 'Abono recibido antes de usar la app', ?, ?, 1, ?, ?, ?, ?)`,
        uid(), d.paid, personId, DEBT_SEED.date, now, r.lastInsertRowId, now, now,
      );
    }
  }
}
