// Obligaciones vinculadas a bolsillos y cuánto falta por mover antes de que venzan.
// Las cuotas de tarjeta salen del mismo cálculo del plan mensual (cardPaymentsForMonth).

import type { SQLiteDatabase } from 'expo-sqlite';

import { cardPaymentsForMonth, getCard, listCards, listRecurring, pocketPaymentsBetween } from '@/db/repo';
import type { Pocket } from '@/db/types';

import { addMonths, daysInMonth, parseDateKey, toDateKey, toMonthKey, todayKey } from './format';

export type Obligation = {
  kind: 'card' | 'recurring';
  refId: number;
  name: string;
  /** Mes del pago ('YYYY-MM') y fecha exacta ('YYYY-MM-DD'). */
  month: string;
  due: string;
  daysLeft: number;
  amount: number;
  /** Ya pagado desde el bolsillo en este ciclo. */
  paid: number;
  remaining: number;
};

export type PocketPlan = {
  obligation: Obligation | null;
  /** Lo que falta mover al bolsillo para cubrir la obligación. */
  toMove: number;
  short: boolean;
  urgent: boolean;
  /** Progreso hacia la meta (0..1) o null si no tiene meta. */
  goalProgress: number | null;
};

const URGENT_DAYS = 7;

export function dueDateIn(month: string, day: number | null): string {
  const last = daysInMonth(month);
  const d = Math.min(Math.max(1, day ?? last), last);
  return `${month}-${String(d).padStart(2, '0')}`;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((parseDateKey(to).getTime() - parseDateKey(from).getTime()) / 86_400_000);
}

function nextDay(key: string): string {
  const d = parseDateKey(key);
  return toDateKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1));
}

/** Primer mes cuyo vencimiento es hoy o después. */
function firstDueMonth(day: number | null, today: string): string {
  const month = toMonthKey(parseDateKey(today));
  return dueDateIn(month, day) >= today ? month : addMonths(month, 1);
}

async function cardObligation(db: SQLiteDatabase, pocket: Pocket, today: string): Promise<Obligation | null> {
  const card = await getCard(db, pocket.card_id!);
  if (!card || card.archived) return null;
  let month = firstDueMonth(card.pay_day, today);
  let ob: Obligation | null = null;
  // Si la cuota de este ciclo ya se pagó desde el bolsillo, la siguiente es la que importa.
  for (let i = 0; i < 2; i++) {
    const due = dueDateIn(month, card.pay_day);
    const from = nextDay(dueDateIn(addMonths(month, -1), card.pay_day));
    const [amount, paid] = await Promise.all([
      cardPaymentsForMonth(db, month, card.id),
      pocketPaymentsBetween(db, pocket.id, from, due),
    ]);
    ob = {
      kind: 'card',
      refId: card.id,
      name: card.name,
      month,
      due,
      daysLeft: daysBetween(today, due),
      amount: Math.round(amount),
      paid,
      remaining: Math.max(0, Math.round(amount) - paid),
    };
    if (ob.remaining > 0) break;
    month = addMonths(month, 1);
  }
  return ob;
}

async function recurringObligation(db: SQLiteDatabase, pocket: Pocket, today: string, allowOverdue: boolean): Promise<Obligation | null> {
  let month = firstDueMonth(null, today);
  for (let i = 0; i < 2; i++) {
    const r = (await listRecurring(db, month)).find((x) => x.id === pocket.recurring_id);
    if (!r) return null;
    // Si no se ha marcado pagado y ya pasó el día, queda vencido (daysLeft negativo).
    const due = dueDateIn(month, r.day);
    if (r.paid || (!allowOverdue && due < today)) {
      month = addMonths(month, 1);
      continue;
    }
    return {
      kind: 'recurring',
      refId: r.id,
      name: r.name,
      month,
      due,
      daysLeft: daysBetween(today, due),
      amount: r.amount,
      paid: 0,
      remaining: r.amount,
    };
  }
  return null;
}

export async function pocketObligation(
  db: SQLiteDatabase,
  pocket: Pocket,
  today = todayKey(),
  allowOverdue = true,
): Promise<Obligation | null> {
  if (pocket.card_id) return cardObligation(db, pocket, today);
  if (pocket.recurring_id) return recurringObligation(db, pocket, today, allowOverdue);
  return null;
}

export function planFor(pocket: Pocket, obligation: Obligation | null): PocketPlan {
  const need = obligation?.remaining ?? 0;
  const toMove = Math.max(0, need - Math.max(0, pocket.balance));
  return {
    obligation,
    toMove,
    short: toMove > 0,
    urgent: toMove > 0 && !!obligation && obligation.daysLeft <= URGENT_DAYS,
    goalProgress: pocket.goal ? Math.max(0, pocket.balance) / pocket.goal : null,
  };
}

export async function pocketPlans(db: SQLiteDatabase, pockets: Pocket[], today = todayKey()) {
  const obs = await Promise.all(pockets.map((p) => pocketObligation(db, p, today)));
  return pockets.map((p, i) => ({ pocket: p, plan: planFor(p, obs[i]) }));
}

function pseudoPocket(fields: Partial<Pocket>): Pocket {
  return {
    id: -1, uid: '', name: '', goal: null, card_id: null, recurring_id: null, archived: 0, created_at: '',
    balance: 0, card_name: null, card_color: null, recurring_name: null, ...fields,
  };
}

/** Tarjetas y gastos fijos con pago próximo que todavía no tienen bolsillo. */
export async function unlinkedObligations(db: SQLiteDatabase, pockets: Pocket[], today = todayKey()) {
  const cardIds = new Set(pockets.map((p) => p.card_id).filter(Boolean));
  const recIds = new Set(pockets.map((p) => p.recurring_id).filter(Boolean));
  const [cards, rec] = await Promise.all([listCards(db), listRecurring(db, toMonthKey(parseDateKey(today)), 'fixed')]);
  const obs = await Promise.all([
    ...cards.filter((c) => !cardIds.has(c.id)).map((c) => pocketObligation(db, pseudoPocket({ card_id: c.id }), today)),
    // Sin bolsillo, un fijo sin marcar cuyo día ya pasó casi siempre ya se pagó: se muestra el próximo.
    ...rec.filter((r) => !recIds.has(r.id)).map((r) => pocketObligation(db, pseudoPocket({ recurring_id: r.id }), today, false)),
  ]);
  return obs.filter((o): o is Obligation => !!o && o.remaining > 0).sort((a, b) => a.due.localeCompare(b.due));
}
