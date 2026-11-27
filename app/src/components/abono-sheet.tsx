// "Abonar": pago parcial o total de UNA deuda. Usa registerAbono, la misma función del selector
// "Abonar a una deuda" del formulario de movimiento.

import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';

import { listPockets, registerAbono } from '@/db/repo';
import type { Movement, Pocket } from '@/db/types';
import { useBump } from '@/hooks/use-data';
import { useTheme } from '@/hooks/use-theme';
import { debtLabel, debtLeft } from '@/lib/debts';
import { money, parseAmount, todayKey, yesterdayKey } from '@/lib/format';

import { AttachmentPicker } from './attachments';
import { Button, Chip, Field, Input, Row, Sheet, Txt } from './ui';

export function AbonoSheet({ debt, onClose, onSaved }: { debt: Movement | null; onClose: () => void; onSaved?: () => void }) {
  return debt ? <Inner debt={debt} onClose={onClose} onSaved={onSaved} /> : null;
}

function Inner({ debt, onClose, onSaved }: { debt: Movement; onClose: () => void; onSaved?: () => void }) {
  const db = useSQLiteContext();
  const bump = useBump();
  const t = useTheme();
  const left = debtLeft(debt);
  const [amountText, setAmountText] = useState(String(left));
  const [date, setDate] = useState(todayKey());
  const [historical, setHistorical] = useState(false);
  const [pockets, setPockets] = useState<Pocket[]>([]);
  const [designateId, setDesignateId] = useState<number | null>(null);
  const [images, setImages] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    listPockets(db).then((ps) => alive && setPockets(ps));
    return () => {
      alive = false;
    };
  }, [db]);

  const amount = parseAmount(amountText);
  const lent = debt.type === 'lent';
  const who = debt.person_name ?? '¿?';

  async function save() {
    if (!amount) return Alert.alert('Falta el monto', 'Escribe cuánto se abonó.');
    if (amount > left) return Alert.alert('Es más de lo que falta', `De esta deuda faltan ${money(left)}.`);
    setSaving(true);
    try {
      await registerAbono(db, {
        debt_id: debt.id,
        amount,
        date,
        historical,
        newImages: images,
        designatePocketId: historical ? null : designateId,
      });
      bump();
      onSaved?.();
      onClose();
    } catch (e) {
      Alert.alert('No se pudo guardar el abono', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const after = Math.max(0, left - (amount ?? 0));

  return (
    <Sheet visible onClose={onClose} title={lent ? `Abono de ${who}` : `Abonar a ${who}`} footer={<Button title="Guardar abono" icon="check" onPress={save} loading={saving} />}>
      <View style={{ backgroundColor: t.infoSoft, borderRadius: 10, padding: 12, gap: 2 }}>
        <Txt bold color={t.info}>
          {debtLabel(debt)} · faltan {money(left)}
        </Txt>
        <Txt variant="small" color={t.info}>
          Original {money(debt.amount)}
          {debt.paid ? ` · abonado ${money(debt.paid)}` : ''}
          {debt.due_date ? ` · vence ${debt.due_date}` : ''}
        </Txt>
      </View>

      <Field label="Valor del abono" hint={amount ? (after === 0 ? 'Con esto queda pagada ✅' : `Después quedan ${money(after)}`) : 'Ej: 200k, 1,4m'}>
        <Input big value={amountText} onChangeText={setAmountText} placeholder="$0" selectTextOnFocus />
        <Row style={{ flexWrap: 'wrap' }}>
          <Chip label="Todo" selected={amount === left} onPress={() => setAmountText(String(left))} />
          <Chip label="La mitad" selected={amount === Math.round(left / 2)} onPress={() => setAmountText(String(Math.round(left / 2)))} />
        </Row>
      </Field>

      <Field label="Fecha">
        <Row style={{ flexWrap: 'wrap' }}>
          <Chip label="Hoy" selected={date === todayKey()} onPress={() => setDate(todayKey())} />
          <Chip label="Ayer" selected={date === yesterdayKey()} onPress={() => setDate(yesterdayKey())} />
          <Input value={date} onChangeText={setDate} placeholder="AAAA-MM-DD" style={{ flex: 1, minWidth: 130, paddingVertical: 8 }} />
        </Row>
      </Field>

      <Field
        label="¿Ya estaba en la cuenta?"
        hint={
          historical
            ? 'Abono viejo: baja la deuda pero no suma a tu saldo ni a los ingresos del mes.'
            : lent
              ? 'Entra como ingreso a la cuenta (vinculado a esta deuda).'
              : 'Sale de la cuenta como pago de esta deuda.'
        }>
        <Row>
          <Chip label={lent ? 'Lo recibo ahora' : 'Lo pago ahora'} selected={!historical} onPress={() => setHistorical(false)} />
          <Chip label="Ya lo había registrado" selected={historical} onPress={() => setHistorical(true)} />
        </Row>
      </Field>

      {!historical && pockets.length ? (
        <Field label="Designar a un bolsillo (opcional)" hint={designateId ? `Al guardar se pasan ${amount ? money(amount) : 'el valor'} a ese bolsillo.` : undefined}>
          <Row style={{ flexWrap: 'wrap' }}>
            {pockets.map((p) => (
              <Chip key={p.id} label={p.name} icon="piggy-bank-outline" selected={designateId === p.id} onPress={() => setDesignateId(designateId === p.id ? null : p.id)} />
            ))}
          </Row>
        </Field>
      ) : null}

      <Field label="Comprobante (opcional)">
        <AttachmentPicker
          items={images.map((uri, i) => ({ key: String(i), uri, remove: () => setImages((x) => x.filter((_, j) => j !== i)) }))}
          onAdd={(uris) => setImages((x) => [...x, ...uris])}
        />
      </Field>
    </Sheet>
  );
}
