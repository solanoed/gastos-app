import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { PocketCard, dueText } from '@/components/pocket-card';
import { PocketForm, type PocketFormInitial } from '@/components/pocket-form';
import { PocketMoveSheet, type PocketMoveInitial } from '@/components/pocket-move';
import { Button, Card, Divider, Empty, Icon, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { accountTotals, listPockets } from '@/db/repo';
import { useData } from '@/hooks/use-data';
import { useTheme } from '@/hooks/use-theme';
import { freeBalance } from '@/lib/finance';
import { money } from '@/lib/format';
import { pocketPlans, unlinkedObligations } from '@/lib/pockets';

export default function Bolsillos() {
  const t = useTheme();
  const [form, setForm] = useState<{ open: boolean; initial?: PocketFormInitial }>({ open: false });
  const [move, setMove] = useState<{ open: boolean; initial?: PocketMoveInitial }>({ open: false });

  const { data } = useData(async (db) => {
    const [pockets, totals] = await Promise.all([listPockets(db), accountTotals(db)]);
    const [plans, unlinked] = await Promise.all([pocketPlans(db, pockets), unlinkedObligations(db, pockets)]);
    return { plans, unlinked, totals };
  }, []);

  if (!data) return <Screen>{null}</Screen>;
  const { plans, unlinked, totals } = data;
  const inPockets = plans.reduce((s, x) => s + x.pocket.balance, 0);
  const free = freeBalance(totals);
  const toMove = plans.reduce((s, x) => s + x.plan.toMove, 0);
  // Primero lo que vence pronto y no alcanza.
  const ordered = [...plans].sort((a, b) => {
    const da = a.plan.short ? (a.plan.obligation?.daysLeft ?? 999) : 1000;
    const dbb = b.plan.short ? (b.plan.obligation?.daysLeft ?? 999) : 1000;
    return da - dbb;
  });

  return (
    <Screen>
      <Card style={{ backgroundColor: t.primarySoft, borderColor: t.primarySoft }}>
        <Txt variant="small" color={t.primary} bold>
          En bolsillos
        </Txt>
        <Txt variant="amount">{money(inPockets)}</Txt>
        <Row between>
          <Txt variant="small" muted>
            Saldo libre en la cuenta
          </Txt>
          <Txt variant="small" bold color={free < 0 ? t.danger : t.text}>
            {money(free)}
          </Txt>
        </Row>
        <Txt variant="caption" muted>
          Ingresos − gastos en efectivo/débito − lo pasado a bolsillos, según lo registrado en la app.
        </Txt>
        {toMove > 0 ? (
          <Txt variant="small" bold color={t.warning}>
            Te falta mover {money(toMove)} para cubrir lo que viene.
          </Txt>
        ) : null}
      </Card>

      <Row>
        <Button title="Mover plata" icon="swap-horizontal" onPress={() => setMove({ open: true })} style={{ flex: 1 }} disabled={plans.length === 0} />
        <Button title="Nuevo bolsillo" icon="plus" variant="secondary" onPress={() => setForm({ open: true })} style={{ flex: 1 }} />
      </Row>

      {plans.length === 0 ? (
        <Card>
          <Empty icon="piggy-bank-outline" title="Sin bolsillos" text="Aparta plata para la tarjeta, el ICETEX o tus metas, como en Bancolombia." />
        </Card>
      ) : (
        ordered.map(({ pocket, plan }) => (
          <PocketCard
            key={pocket.id}
            pocket={pocket}
            plan={plan}
            onPress={() => router.push({ pathname: '/bolsillo/[id]', params: { id: String(pocket.id) } })}
            onMove={(amount) => setMove({ open: true, initial: { mode: 'in', pocketId: pocket.id, amount } })}
          />
        ))
      )}

      {unlinked.length ? (
        <>
          <SectionTitle title="Obligaciones sin bolsillo" />
          <Card>
            {unlinked.map((ob, i) => (
              <View key={`${ob.kind}${ob.refId}`}>
                {i > 0 ? <Divider /> : null}
                <Pressable
                  onPress={() =>
                    setForm({
                      open: true,
                      initial: { name: ob.name, card_id: ob.kind === 'card' ? ob.refId : null, recurring_id: ob.kind === 'recurring' ? ob.refId : null },
                    })
                  }
                  style={{ paddingVertical: 8 }}>
                  <Row>
                    <Icon name={ob.kind === 'card' ? 'credit-card-clock-outline' : 'calendar-clock'} size={20} color={ob.daysLeft <= 7 ? t.warning : t.textSecondary} />
                    <View style={{ flex: 1 }}>
                      <Txt bold>{ob.name}</Txt>
                      <Txt variant="caption" muted>
                        {money(ob.remaining)} · {dueText(ob)}
                      </Txt>
                    </View>
                    <Txt variant="small" bold color={t.primary}>
                      Crear bolsillo
                    </Txt>
                  </Row>
                </Pressable>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <PocketForm visible={form.open} initial={form.initial} onClose={() => setForm({ open: false })} />
      <PocketMoveSheet visible={move.open} initial={move.initial} onClose={() => setMove({ open: false })} />
    </Screen>
  );
}
