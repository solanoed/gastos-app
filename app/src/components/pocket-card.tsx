import { View } from 'react-native';

import type { Pocket } from '@/db/types';
import { useTheme } from '@/hooks/use-theme';
import { capitalize, dayLabel, groupThousands, money, monthLabel } from '@/lib/format';
import { usdPending, type Obligation, type PocketPlan } from '@/lib/pockets';

import { Button, Card, Icon, IconCircle, ProgressBar, Row, Txt } from './ui';

export function dueText(ob: Obligation): string {
  if (ob.daysLeft < 0) return `vencido hace ${-ob.daysLeft} ${ob.daysLeft === -1 ? 'día' : 'días'}`;
  if (ob.daysLeft === 0) return 'vence hoy';
  if (ob.daysLeft === 1) return 'vence mañana';
  return `vence ${dayLabel(ob.due).toLowerCase()} (en ${ob.daysLeft} días)`;
}

type Props = {
  pocket: Pocket;
  plan: PocketPlan;
  onPress?: () => void;
  /** Botón "Mover $X" de la sugerencia. */
  onMove?: (amount: number) => void;
  /** Botón "Pagar USD" cuando hay pendiente en dólares. */
  onPayUsd?: () => void;
};

export function PocketCard({ pocket, plan, onPress, onMove, onPayUsd }: Props) {
  const t = useTheme();
  const ob = plan.obligation;
  const usd = usdPending(pocket);
  const accent = pocket.card_color ?? t.info;
  const tone = plan.urgent ? t.danger : plan.short ? t.warning : t.primary;
  const toneSoft = plan.urgent ? t.dangerSoft : plan.short ? t.warningSoft : t.primarySoft;

  return (
    <Card onPress={onPress} style={{ borderLeftWidth: 5, borderLeftColor: accent }}>
      <Row between>
        <Row style={{ flex: 1 }}>
          <IconCircle icon="piggy-bank-outline" color={accent} size={36} />
          <View style={{ flex: 1 }}>
            <Txt variant="h2" numberOfLines={1}>
              {pocket.name}
            </Txt>
            {ob ? (
              <Txt variant="caption" muted numberOfLines={1}>
                {ob.kind === 'card' ? 'Tarjeta' : 'Gasto fijo'}: {ob.name}
              </Txt>
            ) : null}
          </View>
        </Row>
        <Txt variant="h2" color={pocket.balance < 0 ? t.danger : t.text}>
          {money(pocket.balance)}
        </Txt>
      </Row>

      {pocket.goal ? (
        <View style={{ gap: 2 }}>
          <ProgressBar value={plan.goalProgress ?? 0} color={t.info} height={7} />
          <Row between>
            <Txt variant="caption" muted>
              Meta {money(pocket.goal)} · {Math.floor((plan.goalProgress ?? 0) * 100)}%
            </Txt>
            <Txt variant="caption" muted>
              {pocket.balance >= pocket.goal ? '¡Meta cumplida!' : `Faltan ${money(pocket.goal - Math.max(0, pocket.balance))}`}
            </Txt>
          </Row>
        </View>
      ) : null}

      {ob ? (
        <View style={{ backgroundColor: toneSoft, borderRadius: 10, padding: 10, gap: 4 }}>
          <Row between>
            <Txt variant="small" bold color={tone} style={{ flex: 1 }}>
              {ob.kind === 'card' ? `Cuotas de ${monthLabel(ob.month, false).toLowerCase()}` : ob.name}: {money(ob.remaining)}
            </Txt>
            <Icon name={plan.short ? 'alert-circle-outline' : 'check-circle-outline'} size={18} color={tone} />
          </Row>
          {ob.kind === 'card' ? (
            <Txt variant="caption" color={tone}>
              Es el mínimo en pesos: la suma de las cuotas de {monthLabel(ob.month, false).toLowerCase()} ({money(ob.amount)}).
            </Txt>
          ) : null}
          <Txt variant="caption" color={tone}>
            {capitalize(dueText(ob))}
            {ob.paid ? ` · ya pagaste ${money(ob.paid)} desde aquí` : ''}
          </Txt>
          {plan.short ? (
            <>
              <Txt variant="small" bold color={tone}>
                No alcanza: faltan {money(plan.toMove)}. Mueve {money(plan.toMove)} a {pocket.name}.
              </Txt>
              {plan.fromDebts ? (
                <Txt variant="caption" muted>
                  ¿De dónde? Pendiente en Me deben: {plan.fromDebts}
                </Txt>
              ) : null}
              {onMove ? <Button small title={`Mover ${money(plan.toMove)}`} icon="arrow-right-bold" onPress={() => onMove(plan.toMove)} /> : null}
            </>
          ) : (
            <Txt variant="caption" color={tone}>
              Cubierto{pocket.balance > ob.remaining ? ` · sobran ${money(pocket.balance - ob.remaining)}` : ''}
            </Txt>
          )}
          {ob.prepay > 0 ? (
            <Txt variant="caption" muted>
              Prepago opcional: {money(ob.prepay)} en cuotas futuras a 0%. No vence ahora y no se cuenta como faltante.
            </Txt>
          ) : null}
        </View>
      ) : null}

      {usd ? (
        <View style={{ backgroundColor: t.infoSoft, borderRadius: 10, padding: 10, gap: 4 }}>
          <Txt variant="small" bold color={t.info}>
            Pendiente USD ${groupThousands(usd.usd)}
            {usd.cop != null && usd.rate != null ? ` (≈ ${money(usd.cop)} a TRM ${money(usd.rate)})` : ''}
          </Txt>
          <Txt variant="caption" muted>
            Va aparte de las cuotas en pesos: se paga desde un bolsillo (por ejemplo ahorros) y no suma al faltante.
          </Txt>
          {onPayUsd ? <Button small variant="secondary" title="Pagar USD desde un bolsillo" icon="currency-usd" onPress={onPayUsd} /> : null}
        </View>
      ) : null}
    </Card>
  );
}
