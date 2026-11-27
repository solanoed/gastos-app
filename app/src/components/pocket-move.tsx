import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Alert } from 'react-native';

import { createPocketMove, deleteMovement, getMovement, listPockets, updatePocketMove, USD_PAYMENT_PREFIX } from '@/db/repo';
import type { Pocket } from '@/db/types';
import { useBump } from '@/hooks/use-data';
import { money, parseAmount, todayKey, yesterdayKey } from '@/lib/format';
import type { Obligation } from '@/lib/pockets';

import { Button, Chip, Field, Input, Row, Segmented, Sheet, Txt } from './ui';

export type PocketMoveMode = 'in' | 'out' | 'pay';

export type PocketMoveInitial = {
  mode?: PocketMoveMode;
  pocketId?: number | null;
  amount?: number | null;
  concept?: string;
  /** Obligación a pagar (modo 'pay'): se usa su nombre como concepto y, si es gasto fijo, se marca pagado. */
  obligation?: Obligation | null;
  /** Pago del pendiente en USD de la tarjeta de este bolsillo: al guardar se limpia su `usd_due`. */
  usdOfPocketId?: number | null;
};

const MODES: { value: PocketMoveMode; label: string }[] = [
  { value: 'in', label: 'Meter' },
  { value: 'out', label: 'Sacar' },
  { value: 'pay', label: 'Pagar' },
];

type Props = {
  visible: boolean;
  onClose: () => void;
  /** Si viene, se edita ese movimiento de bolsillo. */
  movementId?: number | null;
  initial?: PocketMoveInitial;
};

export function PocketMoveSheet(props: Props) {
  return props.visible ? <Inner {...props} /> : null;
}

function Inner({ onClose, movementId, initial }: Props) {
  const db = useSQLiteContext();
  const bump = useBump();
  const [pockets, setPockets] = useState<Pocket[]>([]);
  const [mode, setMode] = useState<PocketMoveMode>(initial?.mode ?? 'in');
  const [pocketId, setPocketId] = useState<number | null>(initial?.pocketId ?? null);
  const [amountText, setAmountText] = useState(initial?.amount ? String(Math.round(initial.amount)) : '');
  const [concept, setConcept] = useState(initial?.concept ?? initial?.obligation?.name ?? '');
  const [date, setDate] = useState(todayKey());
  const [opening, setOpening] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const ps = await listPockets(db);
      if (!alive) return;
      setPockets(ps);
      if (movementId) {
        const m = await getMovement(db, movementId);
        if (!alive || !m) return;
        const external = !!m.settled;
        setMode(m.type === 'pocket_in' ? 'in' : external ? 'pay' : 'out');
        setOpening(m.type === 'pocket_in' && external);
        setPocketId(m.pocket_id);
        setAmountText(String(m.amount));
        setConcept(m.concept);
        setDate(m.date.slice(0, 10));
      } else if (!initial?.pocketId && ps[0]) {
        setPocketId(ps[0].id);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const amount = parseAmount(amountText);
  const pocket = pockets.find((p) => p.id === pocketId) ?? null;
  const ob = initial?.obligation ?? null;
  // Pago en dólares: el concepto conserva el prefijo para que no abone a las cuotas en pesos.
  const usdPay = !!initial?.usdOfPocketId && concept.trim().toLowerCase().startsWith(USD_PAYMENT_PREFIX.toLowerCase());

  async function save() {
    if (!pocket) return Alert.alert('Falta el bolsillo', 'Elige a qué bolsillo va la plata.');
    if (!amount) return Alert.alert('Falta el monto', 'Escribe un valor, por ejemplo 500k o 1,2m.');
    if (mode !== 'in' && amount > pocket.balance && !movementId) {
      const ok = await new Promise<boolean>((resolve) =>
        Alert.alert('No alcanza', `${pocket.name} tiene ${money(pocket.balance)}. ¿Registrarlo igual?`, [
          { text: 'Cancelar', style: 'cancel', onPress: () => resolve(false) },
          { text: 'Registrar', onPress: () => resolve(true) },
        ]),
      );
      if (!ok) return;
    }
    setSaving(true);
    try {
      const input = {
        pocket_id: pocket.id,
        type: mode === 'in' ? ('pocket_in' as const) : ('pocket_out' as const),
        amount,
        concept: concept.trim() || (mode === 'in' ? 'A bolsillo' : mode === 'out' ? 'A la cuenta' : 'Pago'),
        date,
        external: mode === 'pay' || (mode === 'in' && opening),
        markRecurring: mode === 'pay' && ob?.kind === 'recurring' && !movementId ? { id: ob.refId, month: ob.month, amount } : null,
        clearUsdPocketId: mode === 'pay' && usdPay && !movementId ? (initial?.usdOfPocketId ?? null) : null,
      };
      if (movementId) await updatePocketMove(db, movementId, input);
      else await createPocketMove(db, input);
      bump();
      onClose();
    } catch (e) {
      Alert.alert('No se pudo guardar', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete() {
    if (!movementId) return;
    Alert.alert('Borrar movimiento', '¿Seguro? El saldo del bolsillo se recalcula.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Borrar',
        style: 'destructive',
        onPress: async () => {
          await deleteMovement(db, movementId);
          bump();
          onClose();
        },
      },
    ]);
  }

  const hints: Record<PocketMoveMode, string> = {
    in: opening ? 'Plata que ya estaba en el bolsillo: no baja el saldo libre.' : 'Sale de la cuenta principal y queda apartada en el bolsillo.',
    out: 'Vuelve del bolsillo a la cuenta principal.',
    pay: 'Se paga directo desde el bolsillo: baja el bolsillo, no el saldo libre, y no se cuenta como gasto nuevo.',
  };

  return (
    <Sheet
      visible
      onClose={onClose}
      title={movementId ? 'Editar movimiento de bolsillo' : 'Mover plata'}
      footer={
        <Row>
          {movementId ? <Button title="Borrar" variant="danger" icon="trash-can-outline" onPress={confirmDelete} /> : null}
          <Button title="Guardar" icon="check" onPress={save} loading={saving} style={{ flex: 1 }} />
        </Row>
      }>
      <Segmented options={MODES} value={mode} onChange={setMode} />
      <Txt variant="small" muted>
        {hints[mode]}
      </Txt>

      <Field label="Bolsillo">
        {pockets.length === 0 ? (
          <Txt muted>Aún no tienes bolsillos.</Txt>
        ) : (
          <Row style={{ flexWrap: 'wrap' }}>
            {pockets.map((p) => (
              <Chip key={p.id} label={`${p.name} · ${money(p.balance)}`} icon="piggy-bank-outline" selected={pocketId === p.id} onPress={() => setPocketId(p.id)} />
            ))}
          </Row>
        )}
      </Field>

      <Field label="Valor" hint={amount ? money(amount) : 'Ej: 500k, 1,2m'}>
        <Input big value={amountText} onChangeText={setAmountText} placeholder="$0" autoFocus={!movementId && !initial?.amount} />
      </Field>

      <Field label={mode === 'pay' ? 'Qué pagas' : 'Concepto (opcional)'}>
        <Input value={concept} onChangeText={setConcept} placeholder={mode === 'pay' ? 'Ej: Pago MasterCard' : 'Ej: cuota de diciembre'} />
      </Field>

      <Field label="Fecha">
        <Row style={{ flexWrap: 'wrap' }}>
          <Chip label="Hoy" selected={date === todayKey()} onPress={() => setDate(todayKey())} />
          <Chip label="Ayer" selected={date === yesterdayKey()} onPress={() => setDate(yesterdayKey())} />
          <Input value={date} onChangeText={setDate} placeholder="AAAA-MM-DD" style={{ flex: 1, minWidth: 130, paddingVertical: 8 }} />
        </Row>
      </Field>

      {mode === 'in' ? (
        <Chip label="Es saldo inicial (ya estaba en el bolsillo)" icon="flag-outline" selected={opening} onPress={() => setOpening(!opening)} />
      ) : null}
      {mode === 'pay' && usdPay && !movementId ? (
        <Txt variant="small" muted>
          Pago en dólares: no abona a las cuotas en pesos y el pendiente USD de la tarjeta queda en cero. Ajusta el valor
          a lo que realmente te debitaron en pesos.
        </Txt>
      ) : null}
      {mode === 'pay' && ob?.kind === 'recurring' && !movementId ? (
        <Txt variant="small" muted>
          {ob.name} queda marcado como pagado en Mi plan.
        </Txt>
      ) : null}
    </Sheet>
  );
}
