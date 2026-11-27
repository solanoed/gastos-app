import { Pressable, View } from 'react-native';

import type { Movement } from '@/db/types';
import { useTheme } from '@/hooks/use-theme';
import { DEBT_STATUS_LABEL } from '@/db/types';
import { debtLeft, debtStatus, dueInfo } from '@/lib/debts';
import { money } from '@/lib/format';

import { Icon, IconCircle, Row, Txt } from './ui';

export function MovementRow({ m, onPress }: { m: Movement; onPress?: () => void }) {
  const t = useTheme();
  const isIncome = m.type === 'income';
  const isDebt = m.type === 'lent' || m.type === 'borrowed';
  const isPocket = m.type === 'pocket_in' || m.type === 'pocket_out';
  const isGroup = m.type === 'group';
  // Abono: ingreso/gasto que paga parte de una deuda, no un movimiento suelto.
  const isAbono = !!m.debt_id;
  const status = isDebt ? debtStatus(m) : null;
  const due = isDebt ? dueInfo(m) : null;

  const title = isPocket
    ? `${m.type === 'pocket_in' ? 'A bolsillo' : m.settled ? 'Pago desde' : 'Desde'} ${m.pocket_name ?? '¿?'}`
    : isAbono
      ? `${m.debt_type === 'borrowed' ? 'Abono a' : 'Abono de'} ${m.person_name ?? '¿?'}`
      : isGroup
        ? `Pago grupal${m.concept ? ` · ${m.concept}` : ''}`
        : isDebt
          ? `${m.type === 'lent' ? 'Me debe' : 'Le debo a'} ${m.person_name ?? '¿?'}`
          : m.cat_name ?? 'Sin categoría';
  // Primero el medio de pago (chip con el color de la tarjeta) y después el comentario.
  const subtitle = isAbono
    ? [`Deuda: ${m.debt_concept || 'Préstamo'}${m.debt_amount ? ` (${money(m.debt_amount)})` : ''}`, m.settled ? 'ya estaba en la cuenta' : null].filter(Boolean).join(' · ')
    : isGroup
      ? [m.cat_name, `te deben ${money(m.group_parts)} · tu parte ${money(Math.max(0, m.amount - m.group_parts))}`].filter(Boolean).join(' · ')
      : isDebt
        ? [
            m.group_id ? `Pago grupal${m.group_concept ? `: ${m.group_concept}` : ''}` : m.cat_name,
            m.concept || null,
            status === 'parcial' ? `faltan ${money(debtLeft(m))}` : null,
            due ? due.label : null,
          ].filter(Boolean).join(' · ')
        : [m.person_name, m.concept || null].filter(Boolean).join(' · ');
  const cardColor = m.card_color ?? t.textSecondary;
  const cardLabel = m.card_name
    ? `${m.card_name}${m.installments && m.installments > 1 ? ` · ${m.installments} cuotas` : ''}`
    : null;

  const amountColor = isIncome ? t.primary : m.type === 'lent' || isPocket ? t.info : m.type === 'borrowed' ? t.warning : t.text;
  const icon = isPocket
    ? m.type === 'pocket_in' ? 'piggy-bank' : m.settled ? 'cash-check' : 'piggy-bank-outline'
    : isAbono
      ? 'hand-coin-outline'
      : isGroup
        ? 'account-group'
        : isDebt ? (m.type === 'lent' ? 'account-arrow-left' : 'account-arrow-right') : m.cat_icon ?? 'help-circle';
  const color = isPocket || isAbono ? t.info : isGroup ? m.cat_color ?? t.info : isDebt ? (m.type === 'lent' ? t.info : t.warning) : m.cat_color ?? '#94A3B8';

  return (
    <Pressable onPress={onPress} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}>
      <Row gap={12} style={{ paddingVertical: 10 }}>
        <IconCircle icon={icon} color={color} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Txt bold numberOfLines={1} style={status === 'pagada' ? { textDecorationLine: 'line-through' } : undefined}>
            {title}
          </Txt>
          {cardLabel || subtitle ? (
            <Row gap={6} style={{ marginTop: 3 }}>
              {cardLabel ? (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    flexShrink: 0,
                    maxWidth: '70%',
                    paddingHorizontal: 7,
                    paddingVertical: 2,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: cardColor + '66',
                    backgroundColor: cardColor + '22',
                  }}>
                  <Icon name="credit-card" size={12} color={cardColor} />
                  <Txt variant="caption" bold numberOfLines={1} style={{ flexShrink: 1 }}>
                    {cardLabel}
                  </Txt>
                </View>
              ) : null}
              {subtitle ? (
                <Txt variant="small" muted numberOfLines={1} style={{ flex: 1 }}>
                  {subtitle}
                </Txt>
              ) : null}
            </Row>
          ) : null}
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Txt bold color={amountColor} style={{ fontVariant: ['tabular-nums'] }}>
            {isIncome ? '+' : m.type === 'pocket_in' ? '→ ' : m.type === 'pocket_out' ? '← ' : ''}
            {money(m.amount)}
          </Txt>
          <Row gap={4}>
            {m.attachment_count > 0 ? <Icon name="paperclip" size={14} color={t.textSecondary} /> : null}
            {status && status !== 'pendiente' ? (
              <Txt variant="caption" color={status === 'pagada' ? t.primary : t.warning}>
                {status === 'pagada' ? 'pagada' : DEBT_STATUS_LABEL[status].toLowerCase()}
              </Txt>
            ) : due && (due.overdue || due.soon) ? (
              <Txt variant="caption" color={due.overdue ? t.danger : t.warning}>
                {due.overdue ? 'vencida' : 'por vencer'}
              </Txt>
            ) : null}
          </Row>
        </View>
      </Row>
    </Pressable>
  );
}
