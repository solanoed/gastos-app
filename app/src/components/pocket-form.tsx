import { router } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';

import { deletePocket, listCards, listRecurring, savePocket, setPocketArchived } from '@/db/repo';
import type { Card, Pocket, Recurring } from '@/db/types';
import { useBump } from '@/hooks/use-data';
import { currentMonth, money, parseAmount } from '@/lib/format';

import { Button, Chip, Field, Input, Row, Sheet, Txt } from './ui';

export type PocketFormInitial = { name?: string; card_id?: number | null; recurring_id?: number | null };

type Props = {
  visible: boolean;
  onClose: () => void;
  pocket?: Pocket | null;
  initial?: PocketFormInitial;
};

export function PocketForm(props: Props) {
  // Remontar al abrir para reiniciar los campos.
  return props.visible ? <Inner {...props} /> : null;
}

type Link = { kind: 'none' } | { kind: 'card'; id: number } | { kind: 'recurring'; id: number };

function initialLink(p?: Pocket | null, i?: PocketFormInitial): Link {
  const card = p ? p.card_id : i?.card_id;
  const rec = p ? p.recurring_id : i?.recurring_id;
  if (card) return { kind: 'card', id: card };
  if (rec) return { kind: 'recurring', id: rec };
  return { kind: 'none' };
}

function Inner({ onClose, pocket, initial }: Props) {
  const db = useSQLiteContext();
  const bump = useBump();
  const [name, setName] = useState(pocket?.name ?? initial?.name ?? '');
  const [goal, setGoal] = useState(pocket?.goal ? String(pocket.goal) : '');
  const [link, setLink] = useState<Link>(initialLink(pocket, initial));
  const [cards, setCards] = useState<Card[]>([]);
  const [recurring, setRecurring] = useState<Recurring[]>([]);

  useEffect(() => {
    let alive = true;
    Promise.all([listCards(db), listRecurring(db, currentMonth())]).then(([cs, rs]) => {
      if (!alive) return;
      setCards(cs);
      setRecurring(rs.filter((r) => r.kind !== 'income'));
    });
    return () => {
      alive = false;
    };
  }, [db]);

  async function save() {
    if (!name.trim()) return Alert.alert('Falta el nombre', 'Ej: TC, ICETEX, ahorros');
    await savePocket(db, {
      id: pocket?.id,
      name: name.trim(),
      goal: parseAmount(goal),
      card_id: link.kind === 'card' ? link.id : null,
      recurring_id: link.kind === 'recurring' ? link.id : null,
    });
    bump();
    onClose();
  }

  function archive() {
    if (!pocket) return;
    Alert.alert('Archivar bolsillo', 'Deja de aparecer en la lista. Sus movimientos se conservan.', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Archivar',
        onPress: async () => {
          await setPocketArchived(db, pocket.id, true);
          bump();
          onClose();
          router.back();
        },
      },
    ]);
  }

  function remove() {
    if (!pocket) return;
    Alert.alert('Eliminar bolsillo', `Se borran "${pocket.name}" y todos sus movimientos. Esto no se puede deshacer.`, [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Eliminar',
        style: 'destructive',
        onPress: async () => {
          await deletePocket(db, pocket.id);
          bump();
          onClose();
          router.back();
        },
      },
    ]);
  }

  return (
    <Sheet
      visible
      onClose={onClose}
      title={pocket ? 'Editar bolsillo' : 'Nuevo bolsillo'}
      footer={
        <Row>
          {pocket ? <Button title="Archivar" variant="secondary" icon="archive-outline" onPress={archive} /> : null}
          {pocket ? <Button title="Eliminar" variant="danger" icon="trash-can-outline" onPress={remove} /> : null}
          <Button title="Guardar" icon="check" onPress={save} style={{ flex: 1 }} />
        </Row>
      }>
      <Field label="Nombre">
        <Input value={name} onChangeText={setName} placeholder="TC, ICETEX, ahorros…" />
      </Field>
      <Field label="Meta de ahorro (opcional)" hint={parseAmount(goal) ? money(parseAmount(goal)!) : 'Ej: 20m'}>
        <Input value={goal} onChangeText={setGoal} placeholder="$0" />
      </Field>
      <Field label="¿Para qué obligación es? (opcional)">
        <Txt variant="small" muted>
          Con una obligación vinculada la app te dice cuánto mover antes de que venza.
        </Txt>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          <Chip label="Ninguna" selected={link.kind === 'none'} onPress={() => setLink({ kind: 'none' })} />
          {cards.map((c) => (
            <Chip
              key={`c${c.id}`}
              label={c.name}
              icon="credit-card"
              color={c.color}
              selected={link.kind === 'card' && link.id === c.id}
              onPress={() => setLink({ kind: 'card', id: c.id })}
            />
          ))}
          {recurring.map((r) => (
            <Chip
              key={`r${r.id}`}
              label={`${r.name} · ${money(r.amount)}`}
              icon={r.kind === 'saving' ? 'piggy-bank-outline' : 'calendar-check'}
              selected={link.kind === 'recurring' && link.id === r.id}
              onPress={() => setLink({ kind: 'recurring', id: r.id })}
            />
          ))}
        </View>
      </Field>
    </Sheet>
  );
}
