import type { SQLiteDatabase } from 'expo-sqlite';

import { eaToMonthly, firstPaymentMonth, paymentInMonth } from '@/lib/finance';
import { deleteImage, persistImage } from '@/lib/files';
import { money, nowStamp } from '@/lib/format';
import { uid } from '@/lib/uid';

import type {
  Attachment,
  Card,
  CardPurchase,
  Category,
  CategoryKind,
  ChatMessage,
  Movement,
  MovementInput,
  MovementType,
  Person,
  Pocket,
  Recurring,
  RecurringKind,
} from './types';
import { abonoTypeFor, isDebtType } from './types';

type DB = SQLiteDatabase;

// ---------- Ajustes ----------

export async function getSetting(db: DB, key: string): Promise<string | null> {
  const r = await db.getFirstAsync<{ value: string | null }>('SELECT value FROM settings WHERE key = ?', key);
  return r?.value ?? null;
}

export async function setSetting(db: DB, key: string, value: string | null) {
  await db.runAsync(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    key,
    value,
  );
}

// ---------- Categorías ----------

export function listCategories(db: DB, opts: { kind?: CategoryKind; includeArchived?: boolean } = {}) {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (!opts.includeArchived) where.push('archived = 0');
  if (opts.kind) {
    where.push('kind = ?');
    params.push(opts.kind);
  }
  const sql = `SELECT * FROM categories ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY sort, name`;
  return db.getAllAsync<Category>(sql, params);
}

/** Categorías de gasto ordenadas por uso en los últimos 60 días (para los chips del chat). */
export function frequentCategories(db: DB, limit = 8) {
  return db.getAllAsync<Category>(
    `SELECT c.*, COUNT(m.id) AS uses FROM categories c
     LEFT JOIN movements m ON m.category_id = c.id AND m.date >= date('now', '-60 day')
     WHERE c.archived = 0 AND c.kind = 'expense'
     GROUP BY c.id ORDER BY uses DESC, c.sort LIMIT ?`,
    limit,
  );
}

export async function saveCategory(
  db: DB,
  c: { id?: number; name: string; icon: string; color: string; kind: CategoryKind; aliases: string; budget: number | null },
) {
  if (c.id) {
    await db.runAsync(
      'UPDATE categories SET name = ?, icon = ?, color = ?, kind = ?, aliases = ?, budget = ? WHERE id = ?',
      c.name, c.icon, c.color, c.kind, c.aliases, c.budget, c.id,
    );
    return c.id;
  }
  const max = await db.getFirstAsync<{ s: number | null }>('SELECT MAX(sort) AS s FROM categories');
  const r = await db.runAsync(
    'INSERT INTO categories (uid, name, icon, color, kind, aliases, budget, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    uid(), c.name, c.icon, c.color, c.kind, c.aliases, c.budget, (max?.s ?? 0) + 1, nowStamp(),
  );
  return r.lastInsertRowId;
}

export async function setCategoryArchived(db: DB, id: number, archived: boolean) {
  await db.runAsync('UPDATE categories SET archived = ? WHERE id = ?', archived ? 1 : 0, id);
}

export async function setCategoryBudget(db: DB, id: number, budget: number | null) {
  await db.runAsync('UPDATE categories SET budget = ? WHERE id = ?', budget, id);
}

// ---------- Deudas: fragmentos SQL ----------

/** Suma de los abonos de la deuda `alias` (un lent o borrowed). */
const debtPaid = (alias: string) => `COALESCE((SELECT SUM(a.amount) FROM movements a WHERE a.debt_id = ${alias}.id), 0)`;
/** Lo que falta de la deuda `alias`: monto − abonos, nunca negativo. */
const debtLeft = (alias: string) => `MAX(0, ${alias}.amount - ${debtPaid(alias)})`;
/**
 * Movimientos que tocan la cuenta. Un abono histórico (debt_id con settled = 1) ya estaba en la cuenta antes de
 * registrarlo: baja la deuda pero no cuenta como ingreso/gasto ni mueve el saldo libre.
 */
const inAccount = (alias: string) => `NOT (${alias}.debt_id IS NOT NULL AND ${alias}.settled = 1)`;
/** Gasto propio: en un pago grupal es el total menos las partes de los demás; los abonos a deudas no son consumo. */
const ownSpend = (alias: string) =>
  `CASE WHEN ${alias}.type = 'group' THEN MAX(0, ${alias}.amount - COALESCE((SELECT SUM(g.amount) FROM movements g WHERE g.group_id = ${alias}.id), 0)) ELSE ${alias}.amount END`;

// ---------- Personas ----------

export function listPeople(db: DB) {
  return db.getAllAsync<Person>('SELECT id, name, phone, photo FROM people ORDER BY name');
}

export function getPerson(db: DB, id: number) {
  return db.getFirstAsync<Person>('SELECT id, name, phone, photo FROM people WHERE id = ?', id);
}

export async function getOrCreatePerson(db: DB, name: string, phone?: string | null, photo?: string | null): Promise<number> {
  const clean = name.trim();
  const found = await db.getFirstAsync<{ id: number }>('SELECT id FROM people WHERE name = ? COLLATE NOCASE', clean);
  if (found) {
    if (phone) await db.runAsync('UPDATE people SET phone = ?, photo = COALESCE(?, photo) WHERE id = ?', phone, photo ?? null, found.id);
    return found.id;
  }
  const r = await db.runAsync(
    'INSERT INTO people (uid, name, phone, photo, created_at) VALUES (?, ?, ?, ?, ?)',
    uid(), clean, phone ?? null, photo ?? null, nowStamp(),
  );
  return r.lastInsertRowId;
}

export async function updatePerson(db: DB, id: number, p: { name: string; phone: string | null; photo: string | null }) {
  await db.runAsync('UPDATE people SET name = ?, phone = ?, photo = ? WHERE id = ?', p.name.trim(), p.phone, p.photo, id);
}

export async function deletePerson(db: DB, id: number) {
  // Los movimientos quedan sin persona (FK ON DELETE SET NULL).
  await db.runAsync('DELETE FROM people WHERE id = ?', id);
}

export type PersonSummary = Person & {
  balance: number; // pendiente: + me debe, - le debo
  pending_count: number;
  total_count: number;
  last_date: string | null;
};

export function peopleSummary(db: DB) {
  return db.getAllAsync<PersonSummary>(
    `SELECT p.id, p.name, p.phone, p.photo,
            COALESCE(SUM(CASE WHEN m.settled = 0 AND m.type = 'lent' THEN ${debtLeft('m')}
                              WHEN m.settled = 0 AND m.type = 'borrowed' THEN -${debtLeft('m')} ELSE 0 END), 0) AS balance,
            COALESCE(SUM(CASE WHEN m.settled = 0 AND m.type IN ('lent', 'borrowed') THEN 1 ELSE 0 END), 0) AS pending_count,
            COUNT(m.id) AS total_count,
            MAX(m.date) AS last_date
     FROM people p LEFT JOIN movements m ON m.person_id = p.id
     GROUP BY p.id
     ORDER BY (balance != 0) DESC, ABS(balance) DESC, last_date DESC, p.name`,
  );
}

// ---------- Movimientos ----------

const MOVEMENT_SELECT = `
  SELECT m.*, c.name AS cat_name, c.icon AS cat_icon, c.color AS cat_color,
         ${debtPaid('m')} AS paid,
         COALESCE((SELECT SUM(g.amount) FROM movements g WHERE g.group_id = m.id), 0) AS group_parts,
         d.type AS debt_type, d.concept AS debt_concept, d.amount AS debt_amount, gp.concept AS group_concept,
         p.name AS person_name, cp.card_id AS card_id, k.name AS card_name, k.color AS card_color,
         cp.installments AS installments, cp.installment_override AS installment_override,
         pk.name AS pocket_name,
         (SELECT COUNT(*) FROM attachments a WHERE a.movement_id = m.id) AS attachment_count
  FROM movements m
  LEFT JOIN categories c ON c.id = m.category_id
  LEFT JOIN pockets pk ON pk.id = m.pocket_id
  LEFT JOIN people p ON p.id = m.person_id
  LEFT JOIN card_purchases cp ON cp.id = m.card_purchase_id
  LEFT JOIN cards k ON k.id = cp.card_id
  LEFT JOIN movements d ON d.id = m.debt_id
  LEFT JOIN movements gp ON gp.id = m.group_id`;

export type MovementFilter = {
  month?: string;
  categoryId?: number | null;
  type?: MovementType | null;
  personId?: number | null;
  cardId?: number | null;
  pocketId?: number | null;
  search?: string;
  /** Historial: las partes de un pago grupal se ven dentro del grupo, no como filas sueltas. */
  hideGroupParts?: boolean;
  debtId?: number | null;
  groupId?: number | null;
  limit?: number;
};

export function listMovements(db: DB, f: MovementFilter = {}) {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (f.month) {
    where.push("substr(m.date, 1, 7) = ?");
    params.push(f.month);
  }
  if (f.categoryId) {
    where.push('m.category_id = ?');
    params.push(f.categoryId);
  }
  if (f.type) {
    where.push('m.type = ?');
    params.push(f.type);
  }
  if (f.personId) {
    where.push('m.person_id = ?');
    params.push(f.personId);
  }
  if (f.cardId) {
    where.push('cp.card_id = ?');
    params.push(f.cardId);
  }
  if (f.pocketId) {
    where.push('m.pocket_id = ?');
    params.push(f.pocketId);
  }
  if (f.hideGroupParts) where.push('m.group_id IS NULL');
  if (f.debtId) {
    where.push('m.debt_id = ?');
    params.push(f.debtId);
  }
  if (f.groupId) {
    where.push('m.group_id = ?');
    params.push(f.groupId);
  }
  if (f.search?.trim()) {
    where.push('(m.concept LIKE ? OR c.name LIKE ? OR p.name LIKE ? OR pk.name LIKE ?)');
    const q = `%${f.search.trim()}%`;
    params.push(q, q, q, q);
  }
  const sql = `${MOVEMENT_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
    ORDER BY m.date DESC, m.id DESC LIMIT ${f.limit ?? 500}`;
  return db.getAllAsync<Movement>(sql, params);
}

export function getMovement(db: DB, id: number) {
  return db.getFirstAsync<Movement>(`${MOVEMENT_SELECT} WHERE m.id = ?`, id);
}

export function listAttachments(db: DB, movementId: number) {
  return db.getAllAsync<Attachment>('SELECT id, movement_id, uri FROM attachments WHERE movement_id = ? ORDER BY id', movementId);
}

async function insertAttachments(db: DB, movementId: number, uris: string[]) {
  for (const u of uris) {
    await db.runAsync(
      'INSERT INTO attachments (uid, movement_id, uri, created_at) VALUES (?, ?, ?, ?)',
      uid(), movementId, u, nowStamp(),
    );
  }
}

async function upsertPurchase(
  db: DB,
  existingId: number | null,
  input: MovementInput,
): Promise<number | null> {
  if (!input.card) return null;
  const card = await db.getFirstAsync<Card>('SELECT * FROM cards WHERE id = ?', input.card.card_id);
  if (!card) throw new Error('La tarjeta no existe');
  const n = Math.max(1, Math.round(input.card.installments));
  const monthly = n === 1 ? 0 : eaToMonthly(card.ea_rate);
  const first = firstPaymentMonth(input.date, card.cut_day, card.pay_day);
  const override = input.card.installment_override ?? null;
  if (existingId) {
    await db.runAsync(
      `UPDATE card_purchases SET card_id = ?, description = ?, amount = ?, installments = ?, monthly_rate = ?,
       installment_override = ?, purchase_date = ?, first_payment_month = ?, category_id = ? WHERE id = ?`,
      card.id, input.concept, input.amount, n, monthly, override, input.date, first, input.category_id, existingId,
    );
    return existingId;
  }
  const r = await db.runAsync(
    `INSERT INTO card_purchases (uid, card_id, description, amount, installments, monthly_rate, installment_override,
     purchase_date, first_payment_month, category_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uid(), card.id, input.concept, input.amount, n, monthly, override, input.date, first, input.category_id, nowStamp(),
  );
  return r.lastInsertRowId;
}

type DebtRow = { id: number; type: MovementType; amount: number; person_id: number | null; settled: number; paid: number };

function getDebtRow(db: DB, id: number) {
  return db.getFirstAsync<DebtRow>(`SELECT m.id, m.type, m.amount, m.person_id, m.settled, ${debtPaid('m')} AS paid FROM movements m WHERE m.id = ?`, id);
}

/**
 * Valida el abono contra su deuda y devuelve la persona de la deuda. `excludeId` es el propio abono al editarlo
 * (su monto anterior no cuenta para lo que falta).
 */
async function checkAbono(db: DB, input: MovementInput, excludeId?: number): Promise<number | null> {
  const debt = await getDebtRow(db, input.debt_id!);
  if (!debt || !isDebtType(debt.type)) throw new Error('La deuda no existe');
  if (input.type !== abonoTypeFor(debt.type)) {
    throw new Error(debt.type === 'lent' ? 'Un abono a lo que te deben es un ingreso' : 'Un abono a lo que debes es un gasto');
  }
  let paid = debt.paid;
  if (excludeId) {
    const prev = await db.getFirstAsync<{ amount: number; debt_id: number | null }>('SELECT amount, debt_id FROM movements WHERE id = ?', excludeId);
    if (prev?.debt_id === debt.id) paid -= prev.amount;
  }
  const left = Math.max(0, debt.amount - paid);
  if (input.amount > left) throw new Error(`El abono supera lo que falta de la deuda (${money(left)})`);
  return debt.person_id;
}

/**
 * Deja `settled` según los abonos: saldada si ya no falta nada. Si la deuda no tiene abonos y no se pide `force`,
 * no se toca (puede haberse saldado a mano con "Marcar saldado").
 */
async function refreshDebtSettled(db: DB, debtId: number | null | undefined, force = true) {
  if (!debtId) return;
  const d = await getDebtRow(db, debtId);
  if (!d || !isDebtType(d.type)) return;
  if (!force && d.paid === 0) return;
  const settled = d.paid >= d.amount ? 1 : 0;
  if (settled === d.settled) return;
  await db.runAsync(
    'UPDATE movements SET settled = ?, settled_at = ?, updated_at = ? WHERE id = ?',
    settled, settled ? nowStamp() : null, nowStamp(), debtId,
  );
}

export async function createMovement(db: DB, input: MovementInput): Promise<number> {
  const stored = await Promise.all((input.newImages ?? []).map((u) => persistImage(u)));
  let id = 0;
  await db.withTransactionAsync(async () => {
    const debtPerson = input.debt_id ? await checkAbono(db, input) : null;
    const personId = debtPerson ?? (input.person_name?.trim() ? await getOrCreatePerson(db, input.person_name, input.person_phone) : null);
    const purchaseId = input.type === 'expense' && !input.debt_id ? await upsertPurchase(db, null, input) : null;
    const now = nowStamp();
    const historical = !!input.debt_id && !!input.historical;
    const r = await db.runAsync(
      `INSERT INTO movements (uid, type, amount, category_id, concept, person_id, date, card_purchase_id, due_date, debt_id,
       settled, settled_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      uid(), input.type, input.amount, input.category_id, input.concept.trim(), personId, input.date, purchaseId,
      isDebtType(input.type) ? input.due_date || null : null, input.debt_id ?? null,
      historical ? 1 : 0, historical ? now : null, now, now,
    );
    id = r.lastInsertRowId;
    await insertAttachments(db, id, stored);
    await refreshDebtSettled(db, input.debt_id);
  });
  return id;
}

export type AbonoInput = {
  debt_id: number;
  amount: number;
  date: string;
  concept?: string;
  /** Ya estaba en la cuenta (no suma al saldo libre). */
  historical?: boolean;
  newImages?: string[];
  /** "Designar a un bolsillo": además del abono, aparta el mismo valor en este bolsillo (pocket_in desde la cuenta). */
  designatePocketId?: number | null;
};

/**
 * Registra un abono (pago parcial o total) contra una deuda. Es la misma función para el botón "Abonar" y para el
 * selector "Abonar a una deuda" del formulario de movimiento.
 */
export async function registerAbono(db: DB, input: AbonoInput): Promise<number> {
  const debt = await getMovement(db, input.debt_id);
  if (!debt || !isDebtType(debt.type)) throw new Error('La deuda no existe');
  const label = debt.concept || (debt.type === 'lent' ? 'Préstamo' : 'Deuda');
  const id = await createMovement(db, {
    type: abonoTypeFor(debt.type),
    amount: input.amount,
    category_id: null,
    concept: input.concept?.trim() || `Abono: ${label}`,
    date: input.date,
    debt_id: debt.id,
    historical: input.historical,
    newImages: input.newImages,
  });
  if (input.designatePocketId) {
    await createPocketMove(db, {
      pocket_id: input.designatePocketId,
      type: 'pocket_in',
      amount: input.amount,
      concept: `Designado: abono de ${debt.person_name ?? label}`,
      date: input.date,
      external: false,
    });
  }
  return id;
}

/** Deudas abiertas (lent/borrowed sin saldar y con algo por pagar), opcionalmente de una persona. */
export async function openDebts(db: DB, personId?: number | null) {
  const rows = await db.getAllAsync<Movement>(
    `${MOVEMENT_SELECT} WHERE m.type IN ('lent', 'borrowed') AND m.settled = 0 ${personId ? 'AND m.person_id = ?' : ''}
     ORDER BY m.due_date IS NULL, m.due_date, m.date, m.id`,
    personId ? [personId] : [],
  );
  return rows.filter((m) => m.amount - m.paid > 0);
}

export type GroupPart = { person_name: string; person_phone?: string | null; amount: number; due_date?: string | null };

export type GroupInput = {
  amount: number;
  category_id: number | null;
  concept: string;
  date: string;
  newImages?: string[];
  /** Partes de los demás: cada una queda como un lent a esa persona dentro del grupo. Lo que sobra es mi parte. */
  parts: GroupPart[];
};

function checkGroup(input: GroupInput) {
  if (!input.parts.length) throw new Error('Agrega al menos una persona al reparto');
  const names = new Set<string>();
  for (const p of input.parts) {
    if (!p.person_name.trim()) throw new Error('Falta el nombre de una persona');
    if (!(p.amount > 0)) throw new Error(`Falta la parte de ${p.person_name}`);
    const k = p.person_name.trim().toLowerCase();
    if (names.has(k)) throw new Error(`${p.person_name} está dos veces en el reparto`);
    names.add(k);
  }
  const sum = input.parts.reduce((s, p) => s + p.amount, 0);
  if (sum > input.amount) throw new Error('Las partes suman más que el total');
}

/** Pago grupal: yo pago toda la cuenta y cada parte de los demás queda como "me debe" vinculada al grupo. */
export async function createGroupPayment(db: DB, input: GroupInput): Promise<number> {
  checkGroup(input);
  const stored = await Promise.all((input.newImages ?? []).map((u) => persistImage(u)));
  let id = 0;
  await db.withTransactionAsync(async () => {
    const now = nowStamp();
    const r = await db.runAsync(
      `INSERT INTO movements (uid, type, amount, category_id, concept, date, created_at, updated_at)
       VALUES (?, 'group', ?, ?, ?, ?, ?, ?)`,
      uid(), input.amount, input.category_id, input.concept.trim(), input.date, now, now,
    );
    id = r.lastInsertRowId;
    await insertAttachments(db, id, stored);
    for (const p of input.parts) await insertGroupPart(db, id, input, p);
  });
  return id;
}

async function insertGroupPart(db: DB, groupId: number, input: GroupInput, p: GroupPart) {
  const personId = await getOrCreatePerson(db, p.person_name, p.person_phone);
  const now = nowStamp();
  await db.runAsync(
    `INSERT INTO movements (uid, type, amount, category_id, concept, person_id, date, due_date, group_id, created_at, updated_at)
     VALUES (?, 'lent', ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uid(), p.amount, input.category_id, groupPartConcept(input.concept), personId, input.date, p.due_date || null, groupId, now, now,
  );
}

const groupPartConcept = (concept: string) => (concept.trim() ? `Parte de ${concept.trim()}` : 'Parte del pago grupal');

export async function updateGroupPayment(db: DB, id: number, input: GroupInput, removedAttachmentIds: number[] = []) {
  checkGroup(input);
  const stored = await Promise.all((input.newImages ?? []).map((u) => persistImage(u)));
  const removed: Attachment[] = [];
  await db.withTransactionAsync(async () => {
    await db.runAsync(
      'UPDATE movements SET amount = ?, category_id = ?, concept = ?, date = ?, updated_at = ? WHERE id = ? AND type = ?',
      input.amount, input.category_id, input.concept.trim(), input.date, nowStamp(), id, 'group',
    );
    const current = await db.getAllAsync<{ id: number; person_name: string; paid: number }>(
      `SELECT m.id, p.name AS person_name, ${debtPaid('m')} AS paid FROM movements m JOIN people p ON p.id = m.person_id WHERE m.group_id = ?`,
      id,
    );
    const byName = new Map(current.map((c) => [c.person_name.toLowerCase(), c]));
    for (const p of input.parts) {
      const cur = byName.get(p.person_name.trim().toLowerCase());
      if (!cur) {
        await insertGroupPart(db, id, input, p);
        continue;
      }
      byName.delete(p.person_name.trim().toLowerCase());
      if (p.amount < cur.paid) throw new Error(`${cur.person_name} ya devolvió más que su nueva parte`);
      await db.runAsync(
        'UPDATE movements SET amount = ?, category_id = ?, concept = ?, date = ?, due_date = ?, updated_at = ? WHERE id = ?',
        p.amount, input.category_id, groupPartConcept(input.concept), input.date, p.due_date || null, nowStamp(), cur.id,
      );
      await refreshDebtSettled(db, cur.id, false);
    }
    for (const gone of byName.values()) {
      if (gone.paid > 0) throw new Error(`${gone.person_name} ya abonó a su parte: no se puede quitar del reparto`);
      await db.runAsync('DELETE FROM movements WHERE id = ?', gone.id);
    }
    for (const aid of removedAttachmentIds) {
      const a = await db.getFirstAsync<Attachment>('SELECT * FROM attachments WHERE id = ? AND movement_id = ?', aid, id);
      if (a) {
        removed.push(a);
        await db.runAsync('DELETE FROM attachments WHERE id = ?', aid);
      }
    }
    await insertAttachments(db, id, stored);
  });
  removed.forEach((a) => deleteImage(a.uri));
}

export async function updateMovement(db: DB, id: number, input: MovementInput, removedAttachmentIds: number[] = []) {
  const current = await db.getFirstAsync<{ card_purchase_id: number | null; type: MovementType; debt_id: number | null; paid: number }>(
    `SELECT m.card_purchase_id, m.type, m.debt_id, ${debtPaid('m')} AS paid FROM movements m WHERE m.id = ?`,
    id,
  );
  if (!current) throw new Error('El movimiento no existe');
  if (current.type === 'group') throw new Error('Un pago grupal se edita desde su detalle');
  if (current.paid > 0 && input.type !== current.type) throw new Error('Esta deuda tiene abonos: no se puede cambiar el tipo');
  const stored = await Promise.all((input.newImages ?? []).map((u) => persistImage(u)));
  const removed: Attachment[] = [];
  await db.withTransactionAsync(async () => {
    const debtPerson = input.debt_id ? await checkAbono(db, input, id) : null;
    const personId = debtPerson ?? (input.person_name?.trim() ? await getOrCreatePerson(db, input.person_name, input.person_phone) : null);
    let purchaseId = current.card_purchase_id;
    if (input.type === 'expense' && input.card && !input.debt_id) {
      purchaseId = await upsertPurchase(db, purchaseId, input);
    } else if (purchaseId) {
      // Ya no es compra con tarjeta: soltar la referencia antes de borrar (el FK borra en cascada).
      await db.runAsync('UPDATE movements SET card_purchase_id = NULL WHERE id = ?', id);
      await db.runAsync('DELETE FROM card_purchases WHERE id = ?', purchaseId);
      purchaseId = null;
    }
    await db.runAsync(
      `UPDATE movements SET type = ?, amount = ?, category_id = ?, concept = ?, person_id = ?, date = ?,
       card_purchase_id = ?, due_date = ?, debt_id = ?, updated_at = ? WHERE id = ?`,
      input.type, input.amount, input.category_id, input.concept.trim(), personId, input.date, purchaseId,
      isDebtType(input.type) ? input.due_date || null : null, input.debt_id ?? null, nowStamp(), id,
    );
    // Abono: recalcular la deuda anterior y la nueva. Deuda: si tiene abonos, un monto nuevo puede saldarla o reabrirla.
    if (current.debt_id && current.debt_id !== input.debt_id) await refreshDebtSettled(db, current.debt_id);
    await refreshDebtSettled(db, input.debt_id);
    if (isDebtType(input.type)) await refreshDebtSettled(db, id, false);
    for (const aid of removedAttachmentIds) {
      const a = await db.getFirstAsync<Attachment>('SELECT * FROM attachments WHERE id = ? AND movement_id = ?', aid, id);
      if (a) {
        removed.push(a);
        await db.runAsync('DELETE FROM attachments WHERE id = ?', aid);
      }
    }
    await insertAttachments(db, id, stored);
  });
  removed.forEach((a) => deleteImage(a.uri));
}

/**
 * Borra un movimiento. Si es una deuda, sus abonos históricos se borran con ella y los que pasaron por la cuenta
 * quedan como ingreso/gasto suelto (debt_id ON DELETE SET NULL). Un pago grupal borra sus partes.
 */
export async function deleteMovement(db: DB, id: number) {
  const atts = await listAttachments(db, id);
  const m = await db.getFirstAsync<{ card_purchase_id: number | null; debt_id: number | null }>(
    'SELECT card_purchase_id, debt_id FROM movements WHERE id = ?',
    id,
  );
  await db.withTransactionAsync(async () => {
    const debts = [id, ...(await db.getAllAsync<{ id: number }>('SELECT id FROM movements WHERE group_id = ?', id)).map((r) => r.id)];
    for (const d of debts) await db.runAsync('DELETE FROM movements WHERE debt_id = ? AND settled = 1', d);
    await db.runAsync('DELETE FROM movements WHERE group_id = ?', id);
    await db.runAsync('DELETE FROM movements WHERE id = ?', id);
    if (m?.card_purchase_id) await db.runAsync('DELETE FROM card_purchases WHERE id = ?', m.card_purchase_id);
    await refreshDebtSettled(db, m?.debt_id);
  });
  atts.forEach((a) => deleteImage(a.uri));
}

export async function setSettled(db: DB, id: number, settled: boolean) {
  await db.runAsync(
    'UPDATE movements SET settled = ?, settled_at = ?, updated_at = ? WHERE id = ?',
    settled ? 1 : 0, settled ? nowStamp() : null, nowStamp(), id,
  );
}

export async function settlePerson(db: DB, personId: number) {
  await db.runAsync(
    `UPDATE movements SET settled = 1, settled_at = ?, updated_at = ?
     WHERE person_id = ? AND type IN ('lent', 'borrowed') AND settled = 0`,
    nowStamp(), nowStamp(), personId,
  );
}

// ---------- Resúmenes ----------

export type CategoryTotal = {
  category_id: number | null;
  name: string;
  icon: string;
  color: string;
  budget: number | null;
  total: number;
  count: number;
};

export async function monthTotals(db: DB, month: string) {
  const r = await db.getFirstAsync<{
    income: number | null;
    expense_cash: number | null;
    expense_card: number | null;
    lent: number | null;
    pocket_net: number | null;
    pocket_net_free: number | null;
    count: number;
  }>(
    `SELECT
       SUM(CASE WHEN m.type = 'income' AND ${inAccount('m')} THEN m.amount END) AS income,
       SUM(CASE WHEN m.type IN ('expense', 'group') AND m.card_purchase_id IS NULL AND ${inAccount('m')} THEN m.amount END) AS expense_cash,
       SUM(CASE WHEN m.type = 'expense' AND m.card_purchase_id IS NOT NULL THEN m.amount END) AS expense_card,
       SUM(CASE WHEN m.type = 'lent' THEN m.amount END) AS lent,
       SUM(CASE WHEN m.settled = 0 AND m.type = 'pocket_in' THEN m.amount
                WHEN m.settled = 0 AND m.type = 'pocket_out' THEN -m.amount END) AS pocket_net,
       SUM(CASE WHEN m.settled = 0 AND pk.card_id IS NULL AND pk.recurring_id IS NULL AND m.type = 'pocket_in' THEN m.amount
                WHEN m.settled = 0 AND pk.card_id IS NULL AND pk.recurring_id IS NULL AND m.type = 'pocket_out' THEN -m.amount END) AS pocket_net_free,
       COUNT(*) AS count
     FROM movements m LEFT JOIN pockets pk ON pk.id = m.pocket_id
     WHERE substr(m.date, 1, 7) = ?`,
    month,
  );
  return {
    income: r?.income ?? 0,
    expenseCash: r?.expense_cash ?? 0,
    expenseCard: r?.expense_card ?? 0,
    lent: r?.lent ?? 0,
    /** Neto movido de la cuenta a bolsillos en el mes (sin saldos iniciales ni pagos desde bolsillo). */
    pocketNet: r?.pocket_net ?? 0,
    /** Lo mismo, solo bolsillos sin obligación vinculada (esa plata ya no está para el día a día). */
    pocketNetFree: r?.pocket_net_free ?? 0,
    count: r?.count ?? 0,
  };
}

/** Consumo por categoría (incluye compras con tarjeta por su valor total). */
export function spendingByCategory(db: DB, month: string) {
  return db.getAllAsync<CategoryTotal>(
    `SELECT m.category_id, COALESCE(c.name, 'Sin categoría') AS name, COALESCE(c.icon, 'help-circle') AS icon,
            COALESCE(c.color, '#94A3B8') AS color, c.budget AS budget,
            SUM(${ownSpend('m')}) AS total, COUNT(*) AS count
     FROM movements m LEFT JOIN categories c ON c.id = m.category_id
     WHERE m.type IN ('expense', 'group') AND m.debt_id IS NULL AND substr(m.date, 1, 7) = ?
     GROUP BY m.category_id ORDER BY total DESC`,
    month,
  );
}

/** Gasto total por mes para los últimos `n` meses terminando en `month`. */
export function monthlyExpenseSeries(db: DB, fromMonth: string, toMonth: string) {
  return db.getAllAsync<{ month: string; total: number }>(
    `SELECT substr(m.date, 1, 7) AS month, SUM(${ownSpend('m')}) AS total FROM movements m
     WHERE m.type IN ('expense', 'group') AND m.debt_id IS NULL AND substr(m.date, 1, 7) BETWEEN ? AND ?
     GROUP BY month ORDER BY month`,
    fromMonth,
    toMonth,
  );
}

export type PersonBalance = { person_id: number; name: string; balance: number; count: number };

/** Saldo pendiente por persona: positivo = me debe, negativo = le debo. */
export function debtBalances(db: DB) {
  return db.getAllAsync<PersonBalance>(
    `SELECT p.id AS person_id, p.name,
            SUM(CASE WHEN m.type = 'lent' THEN ${debtLeft('m')} ELSE -${debtLeft('m')} END) AS balance,
            COUNT(*) AS count
     FROM movements m JOIN people p ON p.id = m.person_id
     WHERE m.type IN ('lent', 'borrowed') AND m.settled = 0
     GROUP BY p.id HAVING balance != 0 ORDER BY ABS(balance) DESC`,
  );
}

// ---------- Plan mensual (recurrentes) ----------

export function listRecurring(db: DB, month: string, kind?: RecurringKind) {
  return db.getAllAsync<Recurring>(
    `SELECT r.*, COALESCE(mk.paid, 0) AS paid, mk.amount AS paid_amount,
            r.saved_initial + COALESCE((SELECT SUM(x.amount) FROM recurring_marks x
              WHERE x.recurring_id = r.id AND x.paid = 1), 0) AS saved_total
     FROM recurring r
     LEFT JOIN recurring_marks mk ON mk.recurring_id = r.id AND mk.month = ?
     WHERE r.active = 1 ${kind ? 'AND r.kind = ?' : ''}
     ORDER BY r.kind, r.sort, r.day, r.name`,
    kind ? [month, kind] : [month],
  );
}

export async function saveRecurring(
  db: DB,
  r: { id?: number; kind: RecurringKind; name: string; amount: number; day: number | null; goal: number | null; saved_initial: number },
) {
  if (r.id) {
    await db.runAsync(
      'UPDATE recurring SET kind = ?, name = ?, amount = ?, day = ?, goal = ?, saved_initial = ? WHERE id = ?',
      r.kind, r.name, r.amount, r.day, r.goal, r.saved_initial, r.id,
    );
    return r.id;
  }
  const res = await db.runAsync(
    'INSERT INTO recurring (uid, kind, name, amount, day, goal, saved_initial, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    uid(), r.kind, r.name, r.amount, r.day, r.goal, r.saved_initial, nowStamp(),
  );
  return res.lastInsertRowId;
}

export async function deleteRecurring(db: DB, id: number) {
  // Se desactiva para no perder el historial de ahorro.
  await db.runAsync('UPDATE recurring SET active = 0 WHERE id = ?', id);
}

export async function setRecurringPaid(db: DB, id: number, month: string, paid: boolean, amount: number) {
  if (paid) {
    await db.runAsync(
      `INSERT INTO recurring_marks (recurring_id, month, paid, amount) VALUES (?, ?, 1, ?)
       ON CONFLICT(recurring_id, month) DO UPDATE SET paid = 1, amount = excluded.amount`,
      id, month, amount,
    );
  } else {
    await db.runAsync('DELETE FROM recurring_marks WHERE recurring_id = ? AND month = ?', id, month);
  }
}

// ---------- Tarjetas ----------

export function listCards(db: DB, includeArchived = false) {
  return db.getAllAsync<Card>(`SELECT * FROM cards ${includeArchived ? '' : 'WHERE archived = 0'} ORDER BY name`);
}

export function getCard(db: DB, id: number) {
  return db.getFirstAsync<Card>('SELECT * FROM cards WHERE id = ?', id);
}

export async function saveCard(
  db: DB,
  c: { id?: number; name: string; credit_limit: number; ea_rate: number; cut_day: number; pay_day: number; color: string },
) {
  if (c.id) {
    await db.runAsync(
      'UPDATE cards SET name = ?, credit_limit = ?, ea_rate = ?, cut_day = ?, pay_day = ?, color = ? WHERE id = ?',
      c.name, c.credit_limit, c.ea_rate, c.cut_day, c.pay_day, c.color, c.id,
    );
    // Recalcular tasa y primer mes de las compras existentes con los datos nuevos de la tarjeta.
    const purchases = await db.getAllAsync<CardPurchase>('SELECT * FROM card_purchases WHERE card_id = ?', c.id);
    const monthly = eaToMonthly(c.ea_rate);
    for (const p of purchases) {
      await db.runAsync(
        'UPDATE card_purchases SET monthly_rate = ?, first_payment_month = ? WHERE id = ?',
        p.installments === 1 ? 0 : monthly, firstPaymentMonth(p.purchase_date, c.cut_day, c.pay_day), p.id,
      );
    }
    return c.id;
  }
  const r = await db.runAsync(
    'INSERT INTO cards (uid, name, credit_limit, ea_rate, cut_day, pay_day, color, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    uid(), c.name, c.credit_limit, c.ea_rate, c.cut_day, c.pay_day, c.color, nowStamp(),
  );
  return r.lastInsertRowId;
}

export async function setCardArchived(db: DB, id: number, archived: boolean) {
  await db.runAsync('UPDATE cards SET archived = ? WHERE id = ?', archived ? 1 : 0, id);
}

export function listPurchases(db: DB, cardId?: number) {
  return db.getAllAsync<CardPurchase>(
    `SELECT cp.*, c.name AS cat_name, c.icon AS cat_icon, c.color AS cat_color,
            (SELECT m.id FROM movements m WHERE m.card_purchase_id = cp.id) AS movement_id
     FROM card_purchases cp
     JOIN cards k ON k.id = cp.card_id AND k.archived = 0
     LEFT JOIN categories c ON c.id = cp.category_id
     ${cardId ? 'WHERE cp.card_id = ?' : ''}
     ORDER BY cp.purchase_date DESC, cp.id DESC`,
    cardId ? [cardId] : [],
  );
}

/** Total a pagar de tarjetas en un mes (todas o una). */
/** `zeroRateInstallments`: solo compras a varias cuotas sin interés (las que se pueden prepagar sin costo). */
export type CardPaymentFilter = { zeroRateInstallments?: boolean };

/** Suma de las cuotas de la tarjeta (o de todas) que vencen en el mes: lo que hay que pagar ese mes (el mínimo en pesos). */
export async function cardPaymentsForMonth(db: DB, month: string, cardId?: number, filter?: CardPaymentFilter) {
  return (await cardPaymentsForMonths(db, [month], cardId, filter))[0];
}

/** Igual que cardPaymentsForMonth para varios meses con una sola consulta. */
export async function cardPaymentsForMonths(db: DB, months: string[], cardId?: number, filter?: CardPaymentFilter) {
  let purchases = await listPurchases(db, cardId);
  if (filter?.zeroRateInstallments) purchases = purchases.filter((p) => p.installments > 1 && p.monthly_rate === 0);
  return months.map((month) => purchases.reduce((s, p) => s + paymentInMonth(p, month), 0));
}

// ---------- Chat ----------

export function listChat(db: DB, limit = 200) {
  return db.getAllAsync<ChatMessage>(
    `SELECT x.*, m.type AS m_type, c.icon AS cat_icon, c.color AS cat_color
     FROM (SELECT * FROM chat_messages ORDER BY id DESC LIMIT ?) x
     LEFT JOIN movements m ON m.id = x.movement_id
     LEFT JOIN categories c ON c.id = m.category_id
     ORDER BY x.id`,
    limit,
  );
}

export async function addChat(db: DB, role: 'user' | 'bot', text: string, movementId: number | null = null) {
  const r = await db.runAsync(
    'INSERT INTO chat_messages (role, text, movement_id, created_at) VALUES (?, ?, ?, ?)',
    role, text, movementId, nowStamp(),
  );
  return r.lastInsertRowId;
}

export async function updateChat(db: DB, id: number, text: string) {
  await db.runAsync('UPDATE chat_messages SET text = ? WHERE id = ?', text, id);
}

export async function clearChat(db: DB) {
  await db.runAsync('DELETE FROM chat_messages');
}

// ---------- Bolsillos ----------

const POCKET_SELECT = `
  SELECT pk.*, k.name AS card_name, k.color AS card_color, r.name AS recurring_name,
         COALESCE((SELECT SUM(CASE WHEN m.type = 'pocket_in' THEN m.amount ELSE -m.amount END)
                   FROM movements m WHERE m.pocket_id = pk.id AND m.type IN ('pocket_in', 'pocket_out')), 0) AS balance
  FROM pockets pk
  LEFT JOIN cards k ON k.id = pk.card_id
  LEFT JOIN recurring r ON r.id = pk.recurring_id`;

export function listPockets(db: DB, includeArchived = false) {
  return db.getAllAsync<Pocket>(`${POCKET_SELECT} ${includeArchived ? '' : 'WHERE pk.archived = 0'} ORDER BY pk.archived, pk.id`);
}

export function getPocket(db: DB, id: number) {
  return db.getFirstAsync<Pocket>(`${POCKET_SELECT} WHERE pk.id = ?`, id);
}

export async function savePocket(
  db: DB,
  p: {
    id?: number;
    name: string;
    goal: number | null;
    card_id: number | null;
    recurring_id: number | null;
    usd_due?: number | null;
    usd_rate?: number | null;
  },
) {
  // El pendiente en USD solo tiene sentido con una tarjeta vinculada.
  const usdDue = p.card_id ? (p.usd_due ?? null) : null;
  const usdRate = p.card_id ? (p.usd_rate ?? null) : null;
  if (p.id) {
    await db.runAsync(
      'UPDATE pockets SET name = ?, goal = ?, card_id = ?, recurring_id = ?, usd_due = ?, usd_rate = ? WHERE id = ?',
      p.name, p.goal, p.card_id, p.recurring_id, usdDue, usdRate, p.id,
    );
    return p.id;
  }
  const r = await db.runAsync(
    'INSERT INTO pockets (uid, name, goal, card_id, recurring_id, usd_due, usd_rate, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    uid(), p.name, p.goal, p.card_id, p.recurring_id, usdDue, usdRate, nowStamp(),
  );
  return r.lastInsertRowId;
}

export async function setPocketArchived(db: DB, id: number, archived: boolean) {
  await db.runAsync('UPDATE pockets SET archived = ? WHERE id = ?', archived ? 1 : 0, id);
}

/** Borra el bolsillo y sus movimientos (si no, quedarían transferencias sueltas sin bolsillo). */
export async function deletePocket(db: DB, id: number) {
  await db.withTransactionAsync(async () => {
    await db.runAsync("DELETE FROM movements WHERE pocket_id = ? AND type IN ('pocket_in', 'pocket_out')", id);
    await db.runAsync('DELETE FROM pockets WHERE id = ?', id);
  });
}

export type PocketMoveInput = {
  pocket_id: number;
  type: 'pocket_in' | 'pocket_out';
  amount: number;
  concept: string;
  date: string;
  /** Contraparte fuera de la cuenta: saldo inicial (entrada) o pago de una obligación (salida). */
  external: boolean;
  category_id?: number | null;
  /** Al pagar un gasto fijo desde el bolsillo, se marca pagado en el plan de ese mes. */
  markRecurring?: { id: number; month: string; amount: number } | null;
  /** Al pagar el pendiente en USD de una tarjeta, se limpia `usd_due` del bolsillo de esa tarjeta. */
  clearUsdPocketId?: number | null;
};

/**
 * Concepto con el que empiezan los pagos en dólares de la tarjeta. Esos pagos no cuentan como abono a las cuotas
 * en pesos (pocketPaymentsBetween los excluye), aunque se hagan desde el bolsillo de la tarjeta.
 */
export const USD_PAYMENT_PREFIX = 'Pago USD';

export async function createPocketMove(db: DB, input: PocketMoveInput): Promise<number> {
  let id = 0;
  await db.withTransactionAsync(async () => {
    const now = nowStamp();
    const r = await db.runAsync(
      `INSERT INTO movements (uid, type, amount, category_id, concept, date, settled, settled_at, pocket_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      uid(), input.type, input.amount, input.category_id ?? null, input.concept.trim(), input.date,
      input.external ? 1 : 0, input.external ? now : null, input.pocket_id, now, now,
    );
    id = r.lastInsertRowId;
    if (input.markRecurring) {
      await setRecurringPaid(db, input.markRecurring.id, input.markRecurring.month, true, input.markRecurring.amount);
    }
    if (input.clearUsdPocketId) {
      await db.runAsync('UPDATE pockets SET usd_due = NULL WHERE id = ?', input.clearUsdPocketId);
    }
  });
  return id;
}

export async function updatePocketMove(db: DB, id: number, input: PocketMoveInput) {
  await db.runAsync(
    `UPDATE movements SET type = ?, amount = ?, concept = ?, date = ?, settled = ?,
     settled_at = CASE WHEN ? = 1 THEN COALESCE(settled_at, ?) ELSE NULL END, pocket_id = ?, updated_at = ? WHERE id = ?`,
    input.type, input.amount, input.concept.trim(), input.date, input.external ? 1 : 0,
    input.external ? 1 : 0, nowStamp(), input.pocket_id, nowStamp(), id,
  );
}

/** Totales históricos para el saldo libre de la cuenta principal. */
export async function accountTotals(db: DB) {
  const r = await db.getFirstAsync<{ income: number | null; expense_cash: number | null; pocket_in: number | null; pocket_out: number | null }>(
    `SELECT
       SUM(CASE WHEN m.type = 'income' AND ${inAccount('m')} THEN m.amount END) AS income,
       SUM(CASE WHEN m.type IN ('expense', 'group') AND m.card_purchase_id IS NULL AND ${inAccount('m')} THEN m.amount END) AS expense_cash,
       SUM(CASE WHEN m.type = 'pocket_in' AND m.settled = 0 THEN m.amount END) AS pocket_in,
       SUM(CASE WHEN m.type = 'pocket_out' AND m.settled = 0 THEN m.amount END) AS pocket_out
     FROM movements m`,
  );
  return {
    income: r?.income ?? 0,
    expenseCash: r?.expense_cash ?? 0,
    pocketIn: r?.pocket_in ?? 0,
    pocketOut: r?.pocket_out ?? 0,
  };
}

/**
 * Pagos en pesos hechos desde un bolsillo entre dos fechas (inclusive), para no sugerir mover lo que ya se pagó.
 * Los pagos en dólares (concepto "Pago USD…") no abonan a las cuotas en pesos.
 */
export async function pocketPaymentsBetween(db: DB, pocketId: number, from: string, to: string) {
  const r = await db.getFirstAsync<{ s: number | null }>(
    `SELECT SUM(amount) AS s FROM movements
     WHERE pocket_id = ? AND type = 'pocket_out' AND settled = 1 AND substr(date, 1, 10) BETWEEN ? AND ?
       AND concept NOT LIKE ?`,
    pocketId, from, to, `${USD_PAYMENT_PREFIX}%`,
  );
  return r?.s ?? 0;
}
