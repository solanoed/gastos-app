import { router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useLayoutEffect, useState } from 'react';

import { MovementRow } from '@/components/movement-row';
import { PocketCard } from '@/components/pocket-card';
import { PocketForm } from '@/components/pocket-form';
import { PocketMoveSheet, type PocketMoveInitial } from '@/components/pocket-move';
import { Button, Card, Empty, IconButton, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { getPocket, listMovements, listPockets, USD_PAYMENT_PREFIX } from '@/db/repo';
import { useData } from '@/hooks/use-data';
import { pocketObligation, planFor, usdPending } from '@/lib/pockets';

export default function BolsilloDetalle() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const pocketId = Number(id);
  const navigation = useNavigation();
  const [editOpen, setEditOpen] = useState(false);
  const [move, setMove] = useState<{ open: boolean; initial?: PocketMoveInitial; movementId?: number }>({ open: false });

  const { data } = useData(async (db) => {
    const pocket = await getPocket(db, pocketId);
    if (!pocket) return { pocket: null, plan: null, movements: [], usdFrom: null };
    const [obligation, movements, all] = await Promise.all([
      pocketObligation(db, pocket),
      listMovements(db, { pocketId }),
      listPockets(db),
    ]);
    // El pago en dólares sale por defecto del primer bolsillo sin obligación (ahorros).
    const usdFrom = all.find((p) => !p.card_id && !p.recurring_id)?.id ?? pocket.id;
    return { pocket, plan: planFor(pocket, obligation), movements, usdFrom };
  }, [pocketId]);

  useLayoutEffect(() => {
    navigation.setOptions({
      title: data?.pocket?.name ?? 'Bolsillo',
      headerRight: () => <IconButton icon="pencil-outline" onPress={() => setEditOpen(true)} />,
    });
  }, [navigation, data?.pocket?.name]);

  if (!data) return <Screen>{null}</Screen>;
  const { pocket, plan, movements, usdFrom } = data;
  if (!pocket || !plan) {
    return (
      <Screen>
        <Txt muted>Este bolsillo ya no existe.</Txt>
        <Button title="Volver" onPress={() => router.back()} />
      </Screen>
    );
  }
  const ob = plan.obligation;
  const open = (initial: PocketMoveInitial) => setMove({ open: true, initial: { pocketId: pocket.id, ...initial } });

  return (
    <Screen>
      <PocketCard
        pocket={pocket}
        plan={plan}
        onMove={(amount) => open({ mode: 'in', amount })}
        onPayUsd={() =>
          setMove({
            open: true,
            initial: {
              mode: 'pay',
              pocketId: usdFrom,
              amount: usdPending(pocket)?.cop ?? null,
              concept: `${USD_PAYMENT_PREFIX} ${pocket.card_name ?? pocket.name}`,
              usdOfPocketId: pocket.id,
            },
          })
        }
      />

      <Row>
        <Button title="Meter" icon="arrow-down-bold" onPress={() => open({ mode: 'in' })} style={{ flex: 1 }} />
        <Button title="Sacar" icon="arrow-up-bold" variant="secondary" onPress={() => open({ mode: 'out' })} style={{ flex: 1 }} />
      </Row>
      <Button
        title={ob ? `Pagar ${ob.name} desde aquí` : 'Pagar algo desde aquí'}
        icon="cash-check"
        variant="secondary"
        onPress={() =>
          open({
            mode: 'pay',
            obligation: ob,
            amount: ob ? Math.min(ob.remaining, Math.max(0, pocket.balance)) || null : null,
            concept: ob ? `Pago ${ob.name}` : '',
          })
        }
      />

      <SectionTitle title="Movimientos" />
      <Card>
        {movements.length === 0 ? (
          <Empty icon="swap-horizontal" title="Sin movimientos" />
        ) : (
          movements.map((m) => <MovementRow key={m.id} m={m} onPress={() => setMove({ open: true, movementId: m.id })} />)
        )}
      </Card>

      <PocketForm visible={editOpen} pocket={pocket} onClose={() => setEditOpen(false)} />
      <PocketMoveSheet visible={move.open} initial={move.initial} movementId={move.movementId} onClose={() => setMove({ open: false })} />
    </Screen>
  );
}
