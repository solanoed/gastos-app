// Estado de cada deuda (lent / borrowed) a partir de sus abonos, vencimientos y el texto del recordatorio.

import type { DebtStatus, Movement } from '@/db/types';

import { money, todayKey } from './format';
import { daysBetween } from './pockets';

/** Días hacia adelante en los que una deuda ya aparece como "por vencer". */
export const DUE_SOON_DAYS = 7;

type DebtLike = Pick<Movement, 'amount' | 'paid' | 'settled'>;

/** Lo que falta por pagar: monto original − abonos (0 si se saldó a mano). */
export function debtLeft(m: DebtLike): number {
  if (m.settled) return 0;
  return Math.max(0, m.amount - (m.paid ?? 0));
}

export function debtStatus(m: DebtLike): DebtStatus {
  if (debtLeft(m) === 0) return 'pagada';
  return (m.paid ?? 0) > 0 ? 'parcial' : 'pendiente';
}

export type DueInfo = { days: number; overdue: boolean; soon: boolean; label: string };

/** Vencimiento de una deuda abierta; null si no tiene fecha o ya está pagada. */
export function dueInfo(m: DebtLike & Pick<Movement, 'due_date'>, today = todayKey()): DueInfo | null {
  if (!m.due_date || debtLeft(m) === 0) return null;
  const days = daysBetween(today, m.due_date);
  const label =
    days < 0 ? `venció hace ${-days} ${-days === 1 ? 'día' : 'días'}` : days === 0 ? 'vence hoy' : days === 1 ? 'vence mañana' : `vence en ${days} días`;
  return { days, overdue: days < 0, soon: days >= 0 && days <= DUE_SOON_DAYS, label };
}

/** Deudas abiertas vencidas o que vencen en ≤ 7 días, la más próxima primero. */
export function dueSoon<T extends DebtLike & Pick<Movement, 'due_date'>>(debts: T[], today = todayKey()): (T & { due: DueInfo })[] {
  return debts
    .map((m) => ({ ...m, due: dueInfo(m, today) }))
    .filter((m): m is T & { due: DueInfo } => !!m.due && (m.due.overdue || m.due.soon))
    .sort((a, b) => a.due.days - b.due.days);
}

export function debtLabel(m: Pick<Movement, 'concept' | 'cat_name' | 'type'>): string {
  return m.concept || m.cat_name || (m.type === 'lent' ? 'Préstamo' : 'Deuda');
}

/** Mensaje de WhatsApp para cobrar una deuda puntual. */
export function reminderText(personName: string, m: Movement): string {
  const first = personName.split(' ')[0];
  const left = debtLeft(m);
  const lines = [`Hola ${first}, te recuerdo lo pendiente de "${debtLabel(m)}" (${m.date.slice(0, 10)}): ${money(left)}.`];
  if (m.paid > 0) lines.push(`Era ${money(m.amount)} y ya abonaste ${money(m.paid)}.`);
  if (m.due_date) lines.push(`Vence el ${m.due_date}.`);
  return lines.join('\n');
}
