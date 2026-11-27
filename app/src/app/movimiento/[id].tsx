import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { useState } from 'react';
import { Modal, Pressable, View } from 'react-native';

import { AbonoSheet } from '@/components/abono-sheet';
import { AttachmentThumb, openAttachment } from '@/components/attachments';
import { DesignateSheet, type DesignateSource } from '@/components/designate-sheet';
import { GroupForm } from '@/components/group-form';
import { MovementForm } from '@/components/movement-form';
import { MovementRow } from '@/components/movement-row';
import { PocketMoveSheet } from '@/components/pocket-move';
import { Button, Card, Divider, IconCircle, ProgressBar, Row, Screen, SectionTitle, Txt } from '@/components/ui';
import { getMovement, getPerson, listAttachments, listMovements, setSettled } from '@/db/repo';
import { DEBT_STATUS_LABEL, isDebtType, isPocketType, MOVEMENT_TYPE_LABEL, type Movement } from '@/db/types';
import { useBump, useData } from '@/hooks/use-data';
import { useTheme } from '@/hooks/use-theme';
import { openWhatsApp } from '@/lib/contacts';
import { debtLeft, debtStatus, dueInfo, reminderText } from '@/lib/debts';
import { dayLabel, money } from '@/lib/format';

const openMovement = (id: number) => router.push({ pathname: '/movimiento/[id]', params: { id: String(id) } });

export default function MovimientoDetalle() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const movementId = Number(id);
  const db = useSQLiteContext();
  const bump = useBump();
  const t = useTheme();
  const [editOpen, setEditOpen] = useState(false);
  const [viewer, setViewer] = useState<string | null>(null);
  const [designate, setDesignate] = useState<DesignateSource | null>(null);
  const [designated, setDesignated] = useState<string | null>(null);
  const [abonar, setAbonar] = useState<Movement | null>(null);

  const { data } = useData(async (d) => {
    const [m, atts] = await Promise.all([getMovement(d, movementId), listAttachments(d, movementId)]);
    // Deuda: sus abonos. Pago grupal: las partes. Persona: para el recordatorio por WhatsApp.
    const [abonos, parts, person] = await Promise.all([
      m && isDebtType(m.type) ? listMovements(d, { debtId: m.id }) : Promise.resolve([] as Movement[]),
      m?.type === 'group' ? listMovements(d, { groupId: m.id }) : Promise.resolve([] as Movement[]),
      m?.person_id ? getPerson(d, m.person_id) : Promise.resolve(null),
    ]);
    return { m, atts, abonos, parts, person };
  }, [movementId]);

  if (!data) return <Screen>{null}</Screen>;
  if (!data.m) {
    // Se borró (por ejemplo desde el formulario).
    return (
      <Screen>
        <Txt muted>Este movimiento ya no existe.</Txt>
        <Button title="Volver" onPress={() => router.back()} />
      </Screen>
    );
  }
  const { m, atts, abonos, parts, person } = data;
  const isDebt = isDebtType(m.type);
  const isGroup = m.type === 'group';
  const status = isDebt ? debtStatus(m) : null;
  const left = isDebt ? debtLeft(m) : 0;
  const due = isDebt ? dueInfo(m) : null;
  const groupBack = parts.reduce((s, p) => s + p.paid, 0);
  const isPocket = isPocketType(m.type);
  const pocketLabel = m.type === 'pocket_in' ? (m.settled ? 'Saldo inicial' : 'Desde la cuenta') : m.settled ? 'Pago de una obligación' : 'De vuelta a la cuenta';

  return (
    <Screen>
      <Card style={{ alignItems: 'center', gap: 6 }}>
        <IconCircle
          icon={isPocket ? 'piggy-bank-outline' : m.debt_id ? 'hand-coin-outline' : isGroup ? 'account-group' : m.cat_icon ?? 'help-circle'}
          color={isPocket || m.debt_id ? t.info : m.cat_color ?? '#94A3B8'}
          size={56}
        />
        <Txt variant="small" muted>
          {m.debt_id ? `Abono · ${MOVEMENT_TYPE_LABEL[m.type].toLowerCase()}` : MOVEMENT_TYPE_LABEL[m.type]}
        </Txt>
        <Txt variant="amount" color={m.type === 'income' ? t.primary : t.text}>
          {money(m.amount)}
        </Txt>
        <Txt bold>{isPocket ? m.pocket_name ?? 'Bolsillo borrado' : m.cat_name ?? 'Sin categoría'}</Txt>
      </Card>

      <Card>
        <Detail label="Fecha" value={dayLabel(m.date.slice(0, 10)) + ` (${m.date.slice(0, 10)})`} />
        {m.concept ? <Detail label="Concepto" value={m.concept} /> : null}
        {isPocket ? <Detail label="Tipo" value={pocketLabel} /> : null}
        {m.person_name ? <Detail label={m.type === 'lent' ? 'Te debe' : m.type === 'borrowed' ? 'Le debes a' : 'Persona'} value={m.person_name} /> : null}
        {m.card_name ? <Detail label="Tarjeta" value={`${m.card_name} · ${m.installments} ${m.installments === 1 ? 'cuota' : 'cuotas'}`} /> : null}
        {isDebt && m.due_date ? <Detail label="Vence" value={`${m.due_date}${due ? ` · ${due.label}` : ''}`} /> : null}
        {isDebt && status ? <Detail label="Estado" value={status === 'pagada' ? 'Pagada ✅' : DEBT_STATUS_LABEL[status]} /> : null}
        {m.debt_id ? (
          <Detail
            label="Abono a la deuda"
            value={`${m.debt_concept || 'Préstamo'}${m.debt_amount ? ` · ${money(m.debt_amount)}` : ''}${m.settled ? ' · ya estaba en la cuenta (no suma al saldo)' : ''}`}
          />
        ) : null}
        {m.group_id ? <Detail label="Parte del pago grupal" value={m.group_concept || 'Pago grupal'} /> : null}
      </Card>
      {m.debt_id ? <Button title="Ver la deuda" icon="arrow-right" variant="secondary" onPress={() => openMovement(m.debt_id!)} /> : null}
      {m.group_id ? <Button title="Ver el pago grupal" icon="account-group" variant="secondary" onPress={() => openMovement(m.group_id!)} /> : null}

      {isDebt ? (
        <Card>
          <Row between>
            <Txt variant="small" muted>
              Abonado {money(m.paid)} de {money(m.amount)}
            </Txt>
            <Txt bold color={left === 0 ? t.primary : m.type === 'lent' ? t.info : t.warning}>
              {left === 0 ? 'Pagada' : `Faltan ${money(left)}`}
            </Txt>
          </Row>
          <ProgressBar value={m.amount ? m.paid / m.amount : 0} color={t.primary} />
          {left > 0 ? (
            <Row>
              <Button title="Abonar" icon="hand-coin-outline" onPress={() => setAbonar(m)} style={{ flex: 1 }} />
              {m.type === 'lent' && person?.phone ? (
                <Button title="Recordar" icon="whatsapp" variant="secondary" onPress={() => openWhatsApp(person.phone!, reminderText(person.name, m))} style={{ flex: 1 }} />
              ) : null}
            </Row>
          ) : null}
          {abonos.length ? (
            <View>
              {abonos.map((a) => (
                <MovementRow key={a.id} m={a} onPress={() => openMovement(a.id)} />
              ))}
            </View>
          ) : null}
        </Card>
      ) : null}

      {isGroup ? (
        <>
          <SectionTitle title="Reparto" />
          <Card>
            <Row between>
              <Txt variant="small" muted>
                Tu parte {money(Math.max(0, m.amount - m.group_parts))}
              </Txt>
              <Txt variant="small" bold>
                Te han devuelto {money(groupBack)} de {money(m.group_parts)}
              </Txt>
            </Row>
            <ProgressBar value={m.group_parts ? groupBack / m.group_parts : 0} color={t.primary} />
            {parts.map((p, i) => {
              const st = debtStatus(p);
              return (
                <View key={p.id}>
                  {i > 0 ? <Divider /> : null}
                  <Row style={{ paddingVertical: 8 }}>
                    <Pressable style={{ flex: 1 }} onPress={() => openMovement(p.id)}>
                      <Txt bold>{p.person_name}</Txt>
                      <Txt variant="caption" muted>
                        Parte {money(p.amount)} · devolvió {money(p.paid)} · {st === 'pagada' ? 'pagada ✅' : `faltan ${money(debtLeft(p))}`}
                      </Txt>
                    </Pressable>
                    {st !== 'pagada' ? <Button title="Abonar" icon="hand-coin-outline" small variant="secondary" onPress={() => setAbonar(p)} /> : null}
                  </Row>
                </View>
              );
            })}
          </Card>
        </>
      ) : null}

      {atts.length ? (
        <Card>
          <Txt variant="small" bold muted>
            {isDebt || isGroup ? 'Recibo' : 'Fotos y documentos'}
          </Txt>
          <Row style={{ flexWrap: 'wrap' }}>
            {atts.map((a) => (
              <AttachmentThumb key={a.id} uri={a.uri} size={100} onPress={() => openAttachment(a.uri, setViewer)} />
            ))}
          </Row>
        </Card>
      ) : null}

      <Row>
        {isDebt ? (
          <Button
            title={m.settled ? 'Marcar pendiente' : 'Marcar saldada'}
            variant="secondary"
            icon={m.settled ? 'undo' : 'check'}
            onPress={async () => {
              await setSettled(db, m.id, !m.settled);
              bump();
            }}
            style={{ flex: 1 }}
          />
        ) : null}
        <Button title="Editar" icon="pencil" onPress={() => setEditOpen(true)} style={{ flex: 1 }} />
      </Row>
      {m.type === 'expense' && !m.debt_id ? (
        <Button
          title={designated ? `Designado a ${designated} ✓` : `Designar ${money(m.amount)} a un bolsillo`}
          icon="piggy-bank-outline"
          variant="secondary"
          onPress={() => setDesignate({ amount: m.amount, label: m.concept || m.cat_name || '', card_id: m.card_id })}
        />
      ) : null}

      {isPocket ? (
        <PocketMoveSheet visible={editOpen} movementId={m.id} onClose={() => setEditOpen(false)} />
      ) : isGroup ? (
        <GroupForm visible={editOpen} movementId={m.id} onClose={() => setEditOpen(false)} />
      ) : (
        <MovementForm visible={editOpen} movementId={m.id} onClose={() => setEditOpen(false)} />
      )}
      <AbonoSheet debt={abonar} onClose={() => setAbonar(null)} />
      <DesignateSheet source={designate} onClose={() => setDesignate(null)} onDone={(p) => setDesignated(p.name)} />

      <Modal visible={!!viewer} transparent onRequestClose={() => setViewer(null)} animationType="fade">
        <Pressable style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', justifyContent: 'center' }} onPress={() => setViewer(null)}>
          {viewer ? <Image source={{ uri: viewer }} style={{ width: '100%', height: '80%' }} contentFit="contain" /> : null}
        </Pressable>
      </Modal>
    </Screen>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Txt variant="caption" muted>
        {label}
      </Txt>
      <Txt>{value}</Txt>
      <Divider />
    </View>
  );
}
