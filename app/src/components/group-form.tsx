// Pago grupal: pagué toda la cuenta (ej. restaurante) y reparto lo de los demás. Cada parte queda como "me debe"
// a esa persona, vinculada al grupo (group_id). Lo que no se reparte es mi parte.

import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Alert, View } from 'react-native';

import { createGroupPayment, deleteMovement, getMovement, listAttachments, listCategories, listMovements, listPeople, updateGroupPayment } from '@/db/repo';
import type { Attachment, Category, Person } from '@/db/types';
import { useBump } from '@/hooks/use-data';
import { useTheme } from '@/hooks/use-theme';
import { pickContact } from '@/lib/contacts';
import { money, parseAmount, todayKey, yesterdayKey } from '@/lib/format';

import { AttachmentPicker } from './attachments';
import { Button, Chip, Divider, Field, IconButton, Input, Row, Sheet, Txt } from './ui';

type PartDraft = { key: string; name: string; phone: string | null; amountText: string; paid: number };

let seq = 0;
const newKey = () => `p${++seq}`;

export function GroupForm({ visible, onClose, movementId, onSaved }: { visible: boolean; onClose: () => void; movementId?: number | null; onSaved?: (id: number) => void }) {
  return visible ? <Inner onClose={onClose} movementId={movementId ?? null} onSaved={onSaved} /> : null;
}

function Inner({ onClose, movementId, onSaved }: { onClose: () => void; movementId: number | null; onSaved?: (id: number) => void }) {
  const db = useSQLiteContext();
  const bump = useBump();
  const t = useTheme();
  const [categories, setCategories] = useState<Category[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [totalText, setTotalText] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [concept, setConcept] = useState('');
  const [date, setDate] = useState(todayKey());
  const [includeMe, setIncludeMe] = useState(true);
  const [parts, setParts] = useState<PartDraft[]>([]);
  const [newName, setNewName] = useState('');
  const [existing, setExisting] = useState<Attachment[]>([]);
  const [removed, setRemoved] = useState<number[]>([]);
  const [images, setImages] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [cats, ps] = await Promise.all([listCategories(db, { kind: 'expense' }), listPeople(db)]);
      if (!alive) return;
      setCategories(cats);
      setPeople(ps);
      if (!movementId) {
        const rest = cats.find((c) => c.name === 'Restaurantes');
        setCategoryId(rest?.id ?? null);
        return;
      }
      const [g, ms, atts] = await Promise.all([getMovement(db, movementId), listMovements(db, { groupId: movementId }), listAttachments(db, movementId)]);
      if (!alive || !g) return;
      setTotalText(String(g.amount));
      setCategoryId(g.category_id);
      setConcept(g.concept);
      setDate(g.date.slice(0, 10));
      setExisting(atts);
      setIncludeMe(g.amount > g.group_parts);
      setParts(ms.map((m) => ({ key: newKey(), name: m.person_name ?? '', phone: null, amountText: String(m.amount), paid: m.paid })));
    })();
    return () => {
      alive = false;
    };
  }, [db, movementId]);

  const total = parseAmount(totalText) ?? 0;
  const partsSum = parts.reduce((s, p) => s + (parseAmount(p.amountText) ?? 0), 0);
  const mine = total - partsSum;

  function addPerson(name: string, phone: string | null = null) {
    const clean = name.trim();
    if (!clean) return;
    if (parts.some((p) => p.name.toLowerCase() === clean.toLowerCase())) return;
    setParts((ps) => [...ps, { key: newKey(), name: clean, phone, amountText: '', paid: 0 }]);
    setNewName('');
  }

  function splitEqually() {
    if (!total) return Alert.alert('Falta el total', 'Escribe primero cuánto fue toda la cuenta.');
    if (!parts.length) return Alert.alert('Falta la gente', 'Agrega a las personas que comparten la cuenta.');
    const n = parts.length + (includeMe ? 1 : 0);
    const each = Math.floor(total / n);
    // Si sobran pesos por el redondeo, quedan en mi parte (o en la primera si no me incluyo).
    const extra = total - each * n;
    setParts((ps) => ps.map((p, i) => ({ ...p, amountText: String(each + (!includeMe && i === 0 ? extra : 0)) })));
  }

  async function save() {
    if (!total) return Alert.alert('Falta el total', '¿Cuánto pagaste en total?');
    if (!parts.length) return Alert.alert('Falta el reparto', 'Agrega al menos a una persona.');
    if (mine < 0) return Alert.alert('No cuadra', `Las partes suman ${money(partsSum)}, más que el total.`);
    setSaving(true);
    try {
      const input = {
        amount: total,
        category_id: categoryId,
        concept,
        date,
        newImages: images,
        parts: parts.map((p) => ({ person_name: p.name, person_phone: p.phone, amount: parseAmount(p.amountText) ?? 0 })),
      };
      let id = movementId;
      if (id) await updateGroupPayment(db, id, input, removed);
      else id = await createGroupPayment(db, input);
      bump();
      onSaved?.(id);
      onClose();
    } catch (e) {
      Alert.alert('No se pudo guardar', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete() {
    if (!movementId) return;
    Alert.alert('Borrar pago grupal', 'Se borran el pago y las partes de cada persona. Lo que ya te devolvieron queda como ingreso suelto.', [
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

  const shownImages = [
    ...existing.filter((a) => !removed.includes(a.id)).map((a) => ({ key: `e${a.id}`, uri: a.uri, remove: () => setRemoved((r) => [...r, a.id]) })),
    ...images.map((uri, i) => ({ key: `n${i}`, uri, remove: () => setImages((x) => x.filter((_, j) => j !== i)) })),
  ];
  const available = people.filter((p) => !parts.some((x) => x.name.toLowerCase() === p.name.toLowerCase()));

  return (
    <Sheet
      visible
      onClose={onClose}
      title={movementId ? 'Editar pago grupal' : 'Pago grupal'}
      footer={
        <Row>
          {movementId ? <Button title="Borrar" variant="danger" icon="trash-can-outline" onPress={confirmDelete} /> : null}
          <Button title="Guardar" icon="check" onPress={save} loading={saving} style={{ flex: 1 }} />
        </Row>
      }>
      <Txt variant="small" muted>
        Pagaste toda la cuenta. Cada parte de los demás queda como “me debe” y se va bajando con sus abonos.
      </Txt>
      <Field label="Total que pagaste" hint={total ? money(total) : 'Ej: 320k'}>
        <Input big value={totalText} onChangeText={setTotalText} placeholder="$0" autoFocus={!movementId} />
      </Field>
      <Field label="Concepto">
        <Input value={concept} onChangeText={setConcept} placeholder="Ej: cena en Andrés" />
      </Field>
      <Field label="Categoría (de tu parte)">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {categories.map((c) => (
            <Chip key={c.id} label={c.name} icon={c.icon} color={c.color} selected={categoryId === c.id} onPress={() => setCategoryId(categoryId === c.id ? null : c.id)} />
          ))}
        </View>
      </Field>
      <Field label="Fecha">
        <Row style={{ flexWrap: 'wrap' }}>
          <Chip label="Hoy" selected={date === todayKey()} onPress={() => setDate(todayKey())} />
          <Chip label="Ayer" selected={date === yesterdayKey()} onPress={() => setDate(yesterdayKey())} />
          <Input value={date} onChangeText={setDate} placeholder="AAAA-MM-DD" style={{ flex: 1, minWidth: 130, paddingVertical: 8 }} />
        </Row>
      </Field>

      <Field label="Reparto">
        <Row style={{ flexWrap: 'wrap' }}>
          <Chip label="Me incluyo en partes iguales" icon="account" selected={includeMe} onPress={() => setIncludeMe(!includeMe)} />
          <Button title="Repartir en partes iguales" icon="division" variant="secondary" small onPress={splitEqually} />
        </Row>
        {parts.map((p) => (
          <View key={p.key} style={{ gap: 4 }}>
            <Row>
              <Txt bold style={{ flex: 1 }} numberOfLines={1}>
                {p.name}
              </Txt>
              <Input
                value={p.amountText}
                onChangeText={(v) => setParts((ps) => ps.map((x) => (x.key === p.key ? { ...x, amountText: v } : x)))}
                placeholder="$0"
                style={{ width: 130, paddingVertical: 8 }}
              />
              {p.paid > 0 ? null : <IconButton icon="close" onPress={() => setParts((ps) => ps.filter((x) => x.key !== p.key))} />}
            </Row>
            {p.paid > 0 ? (
              <Txt variant="caption" muted>
                Ya devolvió {money(p.paid)}
              </Txt>
            ) : null}
            <Divider />
          </View>
        ))}
        <Row>
          <Input value={newName} onChangeText={setNewName} placeholder="Nombre" autoCapitalize="words" style={{ flex: 1 }} onSubmitEditing={() => addPerson(newName)} />
          <Button title="Agregar" icon="plus" variant="secondary" small onPress={() => addPerson(newName)} />
          <IconButton
            icon="account-box-outline"
            onPress={async () => {
              const c = await pickContact();
              if (c?.name) addPerson(c.name, c.phone);
            }}
          />
        </Row>
        {available.length ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {available.map((p) => (
              <Chip key={p.id} label={p.name} icon="account-plus" onPress={() => addPerson(p.name)} />
            ))}
          </View>
        ) : null}
        {total ? (
          <View style={{ backgroundColor: mine < 0 ? t.dangerSoft : t.infoSoft, borderRadius: 10, padding: 12, gap: 2 }}>
            <Txt bold color={mine < 0 ? t.danger : t.info}>
              Mi parte: {money(mine)}
            </Txt>
            <Txt variant="small" color={mine < 0 ? t.danger : t.info}>
              Te deben {money(partsSum)} entre {parts.length} {parts.length === 1 ? 'persona' : 'personas'} · total {money(total)}
            </Txt>
          </View>
        ) : null}
      </Field>

      <Field label="Recibo (foto o PDF)">
        <AttachmentPicker items={shownImages} onAdd={(uris) => setImages((x) => [...x, ...uris])} />
      </Field>
    </Sheet>
  );
}
