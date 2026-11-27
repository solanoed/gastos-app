import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useMemo, useState } from 'react';
import { Alert, View } from 'react-native';

import {
  createMovement,
  createPocketMove,
  deleteMovement,
  getMovement,
  listAttachments,
  listCards,
  listCategories,
  listPeople,
  listPockets,
  openDebts,
  registerAbono,
  updateMovement,
} from '@/db/repo';
import type { Attachment, Card, Category, Movement, MovementType, Person, Pocket } from '@/db/types';
import { abonoTypeFor, isDebtType } from '@/db/types';
import { useBump } from '@/hooks/use-data';
import { useTheme } from '@/hooks/use-theme';
import { eaToMonthly, firstPaymentMonth, installmentAmount } from '@/lib/finance';
import { pickContact } from '@/lib/contacts';
import { debtLabel, debtLeft } from '@/lib/debts';
import { money, monthLabel, parseAmount, todayKey, yesterdayKey } from '@/lib/format';
import { Spacing } from '@/constants/theme';

import { AttachmentPicker } from './attachments';
import { suggestedPocket } from './designate-sheet';

import { Button, Chip, Field, Input, Row, Segmented, Sheet, Txt } from './ui';

export type FormInitial = {
  type?: MovementType;
  amount?: number | null;
  category_id?: number | null;
  concept?: string;
  person?: string;
  date?: string;
  due_date?: string | null;
  /** Abrir ya vinculado a una deuda (abono). */
  debt_id?: number | null;
  card?: { card_id: number; installments: number } | null;
};

function addDays(key: string, n: number): string {
  const [y, m, d] = key.split('-').map(Number);
  const x = new Date(y, m - 1, d + n);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

type Props = {
  visible: boolean;
  onClose: () => void;
  /** Si viene, se edita ese movimiento. */
  movementId?: number | null;
  initial?: FormInitial;
  onSaved?: (id: number, summary: string) => void;
};

const TYPES: { value: MovementType; label: string }[] = [
  { value: 'expense', label: 'Gasto' },
  { value: 'income', label: 'Ingreso' },
  { value: 'lent', label: 'Me deben' },
  { value: 'borrowed', label: 'Yo debo' },
];

const QUICK_INSTALLMENTS = [1, 3, 6, 12, 24, 36];

export function MovementForm({ visible, onClose, movementId, initial, onSaved }: Props) {
  const db = useSQLiteContext();
  const bump = useBump();
  const t = useTheme();

  const [categories, setCategories] = useState<Category[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [people, setPeople] = useState<Person[]>([]);
  const [pockets, setPockets] = useState<Pocket[]>([]);
  const [designateId, setDesignateId] = useState<number | null>(null);
  const [debts, setDebts] = useState<Movement[]>([]);
  const [debtId, setDebtId] = useState<number | null>(null);
  const [dueDate, setDueDate] = useState('');

  const [type, setType] = useState<MovementType>('expense');
  const [amountText, setAmountText] = useState('');
  const [categoryId, setCategoryId] = useState<number | null>(null);
  const [concept, setConcept] = useState('');
  const [person, setPerson] = useState('');
  const [personPhone, setPersonPhone] = useState<string | null>(null);
  const [date, setDate] = useState(todayKey());
  const [payWithCard, setPayWithCard] = useState(false);
  const [cardId, setCardId] = useState<number | null>(null);
  const [installmentsText, setInstallmentsText] = useState('1');
  const [overrideText, setOverrideText] = useState('');
  const [existing, setExisting] = useState<Attachment[]>([]);
  const [removed, setRemoved] = useState<number[]>([]);
  const [newImages, setNewImages] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  // Cargar catálogos y datos iniciales cada vez que se abre.
  useEffect(() => {
    if (!visible) return;
    let alive = true;
    (async () => {
      const [cats, cs, ps, pks, ds] = await Promise.all([listCategories(db), listCards(db), listPeople(db), listPockets(db), openDebts(db)]);
      if (!alive) return;
      setDebts(ds);
      setCategories(cats);
      setCards(cs);
      setPeople(ps);
      setPockets(pks);
      setDesignateId(null);
      setRemoved([]);
      setNewImages([]);
      setPersonPhone(null);
      if (movementId) {
        const m = await getMovement(db, movementId);
        const atts = await listAttachments(db, movementId);
        if (!alive || !m) return;
        setType(m.type);
        setAmountText(String(m.amount));
        setCategoryId(m.category_id);
        setConcept(m.concept);
        setPerson(m.person_name ?? '');
        setDate(m.date.slice(0, 10));
        setDueDate(m.due_date ?? '');
        setDebtId(m.debt_id);
        // La deuda de un abono ya puede estar saldada: se agrega para que siga en el selector.
        if (m.debt_id && !ds.some((d) => d.id === m.debt_id)) {
          const d = await getMovement(db, m.debt_id);
          if (alive && d) setDebts([...ds, d]);
        }
        setPayWithCard(!!m.card_id);
        setCardId(m.card_id ?? cs[0]?.id ?? null);
        setInstallmentsText(String(m.installments ?? 1));
        setOverrideText(m.installment_override ? String(m.installment_override) : '');
        setExisting(atts);
      } else {
        const i = initial ?? {};
        setType(i.type ?? 'expense');
        setAmountText(i.amount ? String(i.amount) : '');
        setCategoryId(i.category_id ?? null);
        setConcept(i.concept ?? '');
        setDate(i.date ?? todayKey());
        setDueDate(i.due_date ?? '');
        setDebtId(i.debt_id ?? null);
        const linked = i.debt_id ? ds.find((d) => d.id === i.debt_id) : null;
        setPerson(linked?.person_name ?? i.person ?? '');
        if (linked) {
          setType(abonoTypeFor(linked.type as 'lent' | 'borrowed'));
          if (!i.amount) setAmountText(String(debtLeft(linked)));
        }
        setPayWithCard(!!i.card);
        setCardId(i.card?.card_id || cs[0]?.id || null);
        setInstallmentsText(String(i.card?.installments ?? 1));
        setOverrideText('');
        setExisting([]);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, movementId]);

  const amount = parseAmount(amountText);
  const isDebt = isDebtType(type);
  // Ingreso con persona = alguien me paga (abona a un "me debe"); gasto con persona = yo pago (abona a un "debo").
  const canAbono = type === 'income' || type === 'expense';
  const personDebts = canAbono
    ? debts.filter(
        (d) =>
          d.type === (type === 'income' ? 'lent' : 'borrowed') &&
          (d.id === debtId || (!!person.trim() && (d.person_name ?? '').toLowerCase() === person.trim().toLowerCase())),
      )
    : [];
  const selectedDebt = canAbono ? personDebts.find((d) => d.id === debtId) ?? null : null;

  const kind = type === 'income' ? 'income' : 'expense';
  const visibleCats = categories.filter((c) => c.kind === kind);
  const card = cards.find((c) => c.id === cardId) ?? null;
  const installments = Math.max(1, parseInt(installmentsText, 10) || 1);
  const override = parseAmount(overrideText);

  const cardPreview = useMemo(() => {
    if (!payWithCard || !card || !amount) return null;
    const rate = installments === 1 ? 0 : eaToMonthly(card.ea_rate);
    const cuota = override ?? installmentAmount(amount, installments, rate);
    const first = firstPaymentMonth(date, card.cut_day, card.pay_day);
    return { cuota, total: cuota * installments, first };
  }, [payWithCard, card, amount, installments, override, date]);

  const designateSuggestion = suggestedPocket(pockets, {
    amount: amount ?? 0,
    label: concept || categories.find((c) => c.id === categoryId)?.name || '',
    card_id: payWithCard ? cardId : null,
  });

  async function save() {
    if (!amount) return Alert.alert('Falta el monto', 'Escribe un valor, por ejemplo 15000 o 32k.');
    if (isDebt && !person.trim()) return Alert.alert('Falta la persona', '¿Quién te debe o a quién le debes?');
    if (isDebt && dueDate.trim() && !/^\d{4}-\d{2}-\d{2}$/.test(dueDate.trim())) {
      return Alert.alert('Fecha de vencimiento', 'Usa el formato AAAA-MM-DD, por ejemplo 2026-12-15.');
    }
    if (type === 'expense' && payWithCard && !card && !selectedDebt) return Alert.alert('Falta la tarjeta', 'Crea una tarjeta en la pestaña Tarjetas.');
    setSaving(true);
    try {
      const input = {
        type,
        amount,
        category_id: categoryId,
        concept,
        person_name: person.trim() ? person : null,
        person_phone: person.trim() ? personPhone : null,
        date,
        due_date: isDebt ? dueDate.trim() || null : null,
        debt_id: selectedDebt?.id ?? null,
        newImages,
        card: type === 'expense' && payWithCard && card && !selectedDebt ? { card_id: card.id, installments, installment_override: override } : null,
      };
      let id: number;
      if (movementId) {
        await updateMovement(db, movementId, input, removed);
        id = movementId;
      } else if (selectedDebt) {
        // Mismo camino que el botón "Abonar" (registerAbono), con la designación a bolsillo incluida.
        id = await registerAbono(db, {
          debt_id: selectedDebt.id,
          amount,
          date,
          concept: concept.trim() || undefined,
          newImages,
          designatePocketId: designateId,
        });
      } else {
        id = await createMovement(db, input);
        const target = type === 'expense' ? pockets.find((p) => p.id === designateId) : null;
        if (target) {
          const label = concept.trim() || categories.find((c) => c.id === categoryId)?.name || '';
          await createPocketMove(db, {
            pocket_id: target.id,
            type: 'pocket_in',
            amount,
            concept: label ? `Designado: ${label}` : 'Designado',
            date: todayKey(),
            external: false,
          });
        }
      }
      bump();
      const cat = categories.find((c) => c.id === categoryId);
      onSaved?.(id, `${selectedDebt ? `Abono de ${person}` : cat?.name ?? (isDebt ? person : 'Movimiento')} · ${money(amount)}`);
      onClose();
    } catch (e) {
      Alert.alert('No se pudo guardar', (e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function confirmDelete() {
    if (!movementId) return;
    Alert.alert('Borrar movimiento', '¿Seguro? También se borran sus fotos y, si fue con tarjeta, la compra a cuotas.', [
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

  const yesterday = yesterdayKey();
  const shownImages = [
    ...existing.filter((a) => !removed.includes(a.id)).map((a) => ({ key: `e${a.id}`, uri: a.uri, remove: () => setRemoved((r) => [...r, a.id]) })),
    ...newImages.map((uri, i) => ({ key: `n${i}`, uri, remove: () => setNewImages((n) => n.filter((_, j) => j !== i)) })),
  ];

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={movementId ? 'Editar movimiento' : 'Nuevo movimiento'}
      footer={
        <Row>
          {movementId ? <Button title="Borrar" variant="danger" icon="trash-can-outline" onPress={confirmDelete} /> : null}
          <Button title="Guardar" icon="check" onPress={save} loading={saving} style={{ flex: 1 }} />
        </Row>
      }>
      <Segmented options={TYPES} value={type} onChange={setType} />

      <Field label="Valor" hint={amount ? money(amount) : 'Ej: 15000, 32k, 1,5m'}>
        <Input big value={amountText} onChangeText={setAmountText} placeholder="$0" keyboardType="default" autoFocus={!movementId} />
      </Field>

      <Field label={isDebt ? 'Categoría (opcional)' : 'Categoría'}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {visibleCats.map((c) => (
            <Chip
              key={c.id}
              label={c.name}
              icon={c.icon}
              color={c.color}
              selected={categoryId === c.id}
              onPress={() => setCategoryId(categoryId === c.id ? null : c.id)}
            />
          ))}
        </View>
      </Field>

      {isDebt || canAbono ? (
        <Field
          label={
            type === 'lent' ? '¿Quién te debe?' : type === 'borrowed' ? '¿A quién le debes?' : type === 'income' ? '¿Quién te pagó? (opcional)' : '¿A quién le pagaste? (opcional)'
          }>
          <Row>
            <Input value={person} onChangeText={setPerson} placeholder="Nombre" autoCapitalize="words" style={{ flex: 1 }} />
            <Button
              title="Contactos"
              icon="account-box-outline"
              variant="secondary"
              small
              onPress={async () => {
                const c = await pickContact();
                if (c?.name) {
                  setPerson(c.name);
                  setPersonPhone(c.phone);
                }
              }}
            />
          </Row>
          {people.length ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
              {people.map((p) => (
                <Chip
                  key={p.id}
                  label={p.name}
                  icon="account"
                  selected={person.toLowerCase() === p.name.toLowerCase()}
                  onPress={() => {
                    const same = person.toLowerCase() === p.name.toLowerCase();
                    setPerson(same && !isDebt ? '' : p.name);
                    if (same || !isDebt) setDebtId(null);
                  }}
                />
              ))}
            </View>
          ) : null}
        </Field>
      ) : null}

      {personDebts.length ? (
        <Field label="Abonar a una deuda" hint={selectedDebt ? `Este pago baja esa deuda. Después quedan ${money(Math.max(0, debtLeft(selectedDebt) - (movementId ? 0 : amount ?? 0)))}.` : 'Elige una para que el pago quede vinculado y baje lo que falta.'}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {personDebts.map((d) => (
              <Chip
                key={d.id}
                icon={d.type === 'lent' ? 'account-arrow-left' : 'account-arrow-right'}
                label={`${debtLabel(d)} · faltan ${money(debtLeft(d))}`}
                selected={debtId === d.id}
                onPress={() => setDebtId(debtId === d.id ? null : d.id)}
              />
            ))}
          </View>
        </Field>
      ) : null}

      {isDebt ? (
        <Field label="Vence (opcional)" hint={dueDate ? undefined : 'Sin fecha de vencimiento'}>
          <Row style={{ flexWrap: 'wrap' }}>
            <Chip label="Sin fecha" selected={!dueDate} onPress={() => setDueDate('')} />
            {[7, 15, 30].map((n) => (
              <Chip key={n} label={`${n} días`} selected={dueDate === addDays(date, n)} onPress={() => setDueDate(addDays(date, n))} />
            ))}
            <Input value={dueDate} onChangeText={setDueDate} placeholder="AAAA-MM-DD" style={{ flex: 1, minWidth: 130, paddingVertical: 8 }} />
          </Row>
        </Field>
      ) : null}

      <Field label="Concepto (opcional)">
        <Input value={concept} onChangeText={setConcept} placeholder="Ej: almuerzo con Víctor" />
      </Field>

      <Field label="Fecha">
        <Row style={{ flexWrap: 'wrap' }}>
          <Chip label="Hoy" selected={date === todayKey()} onPress={() => setDate(todayKey())} />
          <Chip label="Ayer" selected={date === yesterday} onPress={() => setDate(yesterday)} />
          <Input value={date} onChangeText={setDate} placeholder="AAAA-MM-DD" style={{ flex: 1, minWidth: 130, paddingVertical: 8 }} />
        </Row>
      </Field>

      {type === 'expense' && !selectedDebt ? (
        <Field label="¿Cómo pagaste?">
          <Segmented
            options={[
              { value: 'cash', label: 'Efectivo / débito' },
              { value: 'card', label: 'Tarjeta de crédito' },
            ]}
            value={payWithCard ? 'card' : 'cash'}
            onChange={(v) => setPayWithCard(v === 'card')}
          />
          {payWithCard ? (
            cards.length === 0 ? (
              <Txt muted>Aún no tienes tarjetas. Créalas en la pestaña Tarjetas.</Txt>
            ) : (
              <View style={{ gap: Spacing.two, marginTop: Spacing.one }}>
                <Row style={{ flexWrap: 'wrap' }}>
                  {cards.map((c) => (
                    <Chip key={c.id} label={c.name} icon="credit-card" color={c.color} selected={cardId === c.id} onPress={() => setCardId(c.id)} />
                  ))}
                </Row>
                <Txt variant="small" muted bold>
                  Cuotas
                </Txt>
                <Row style={{ flexWrap: 'wrap' }}>
                  {QUICK_INSTALLMENTS.map((n) => (
                    <Chip key={n} label={String(n)} selected={installments === n} onPress={() => setInstallmentsText(String(n))} />
                  ))}
                  <Input value={installmentsText} onChangeText={setInstallmentsText} keyboardType="number-pad" style={{ width: 70, paddingVertical: 8 }} />
                </Row>
                <Input
                  value={overrideText}
                  onChangeText={setOverrideText}
                  placeholder="Cuota exacta del extracto (opcional)"
                />
                {cardPreview ? (
                  <View style={{ backgroundColor: t.infoSoft, borderRadius: 10, padding: 12, gap: 2 }}>
                    <Txt bold color={t.info}>
                      {installments} × {money(cardPreview.cuota)}
                    </Txt>
                    <Txt variant="small" color={t.info}>
                      Total {money(cardPreview.total)} · intereses {money(cardPreview.total - (amount ?? 0))}
                    </Txt>
                    <Txt variant="small" color={t.info}>
                      Primera cuota: {monthLabel(cardPreview.first)}
                    </Txt>
                  </View>
                ) : null}
              </View>
            )
          ) : null}
        </Field>
      ) : null}

      {(type === 'expense' || selectedDebt) && !movementId && pockets.length ? (
        <Field label="Designar el mismo valor a un bolsillo (opcional)">
          <Row style={{ flexWrap: 'wrap' }}>
            {pockets.map((p) => (
              <Chip
                key={p.id}
                label={p.name}
                icon="piggy-bank-outline"
                selected={designateId === p.id}
                onPress={() => setDesignateId(designateId === p.id ? null : p.id)}
              />
            ))}
          </Row>
          {designateSuggestion && designateId === null ? (
            <Txt variant="small" muted>
              ¿Lo apartas en {designateSuggestion.name}? Tócalo y al guardar se pasa {amount ? money(amount) : 'el valor'} al bolsillo.
            </Txt>
          ) : null}
        </Field>
      ) : null}

      <Field label={isDebt || selectedDebt ? 'Recibo (foto o PDF)' : 'Fotos o PDF (facturas, recuerdos)'}>
        <AttachmentPicker items={shownImages} onAdd={(uris) => setNewImages((prev) => [...prev, ...uris])} />
      </Field>
    </Sheet>
  );
}
