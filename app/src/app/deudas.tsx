import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';

import { AbonoSheet } from '@/components/abono-sheet';
import { GroupForm } from '@/components/group-form';
import { MovementForm } from '@/components/movement-form';
import { Avatar, Button, Card, Divider, Empty, Icon, Row, Screen, SectionTitle, StatTile, Txt } from '@/components/ui';
import { listPeople, openDebts } from '@/db/repo';
import { DEBT_STATUS_LABEL, type Movement, type MovementType, type Person } from '@/db/types';
import { useData } from '@/hooks/use-data';
import { useTheme } from '@/hooks/use-theme';
import { openWhatsApp } from '@/lib/contacts';
import { debtLabel, debtLeft, debtStatus, dueInfo, dueSoon, reminderText } from '@/lib/debts';
import { money, moneyShort } from '@/lib/format';

type PersonGroup = { person_id: number; name: string; total: number; debts: Movement[] };

function byPerson(debts: Movement[]): PersonGroup[] {
  const map = new Map<number, PersonGroup>();
  for (const d of debts) {
    const id = d.person_id ?? 0;
    const g = map.get(id) ?? { person_id: id, name: d.person_name ?? 'Sin persona', total: 0, debts: [] };
    g.total += debtLeft(d);
    g.debts.push(d);
    map.set(id, g);
  }
  return [...map.values()].sort((a, b) => b.total - a.total);
}

const openPerson = (id: number) => router.push({ pathname: '/persona/[id]', params: { id: String(id) } });
const openMovement = (id: number) => router.push({ pathname: '/movimiento/[id]', params: { id: String(id) } });

export default function Deudas() {
  const t = useTheme();
  const [form, setForm] = useState<MovementType | null>(null);
  const [groupOpen, setGroupOpen] = useState(false);
  const [abonar, setAbonar] = useState<Movement | null>(null);
  const { data } = useData(async (db) => {
    const [debts, people] = await Promise.all([openDebts(db), listPeople(db)]);
    return { debts, people };
  }, []);

  if (!data) return <Screen>{null}</Screen>;
  const phones = new Map<number, Person>(data.people.map((p) => [p.id, p]));
  const lent = byPerson(data.debts.filter((d) => d.type === 'lent'));
  const borrowed = byPerson(data.debts.filter((d) => d.type === 'borrowed'));
  const owedToMe = lent.reduce((s, g) => s + g.total, 0);
  const iOwe = borrowed.reduce((s, g) => s + g.total, 0);
  const soon = dueSoon(data.debts);

  function remind(d: Movement) {
    const p = d.person_id ? phones.get(d.person_id) : null;
    if (p?.phone) openWhatsApp(p.phone, reminderText(p.name, d));
  }

  const section = (title: string, groups: PersonGroup[], color: string, emptyText: string) => (
    <>
      <SectionTitle title={title} />
      {groups.length === 0 ? (
        <Card>
          <Txt muted>{emptyText}</Txt>
        </Card>
      ) : (
        <Card>
          {groups.map((g, i) => (
            <View key={g.person_id} style={{ gap: 6 }}>
              {i > 0 ? <Divider /> : null}
              <Pressable onPress={() => g.person_id && openPerson(g.person_id)} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, paddingTop: 8 })}>
                <Row gap={12}>
                  <Avatar name={g.name} color={color} />
                  <Txt bold style={{ flex: 1 }}>
                    {g.name}
                  </Txt>
                  <Txt bold color={color}>
                    {money(g.total)}
                  </Txt>
                  <Icon name="chevron-right" color={t.textSecondary} />
                </Row>
              </Pressable>
              {g.debts.map((d) => {
                const due = dueInfo(d);
                const st = debtStatus(d);
                return (
                  <Pressable key={d.id} onPress={() => openMovement(d.id)} style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1, paddingLeft: 52, paddingBottom: 6 })}>
                    <Row between>
                      <View style={{ flex: 1 }}>
                        <Txt variant="small" numberOfLines={1}>
                          {debtLabel(d)} · {d.date.slice(0, 10)}
                        </Txt>
                        <Txt variant="caption" color={due?.overdue ? t.danger : due?.soon ? t.warning : t.textSecondary}>
                          {DEBT_STATUS_LABEL[st]}
                          {st === 'parcial' ? ` · abonado ${money(d.paid)} de ${money(d.amount)}` : ''}
                          {due ? ` · ${due.label}` : ''}
                        </Txt>
                      </View>
                      <Txt variant="small" bold>
                        {money(debtLeft(d))}
                      </Txt>
                      <Button title="Abonar" small variant="ghost" onPress={() => setAbonar(d)} />
                    </Row>
                  </Pressable>
                );
              })}
            </View>
          ))}
        </Card>
      )}
    </>
  );

  return (
    <Screen>
      <Row>
        <StatTile label="Me deben" value={moneyShort(owedToMe)} color={t.info} sub={`${lent.length} ${lent.length === 1 ? 'persona' : 'personas'}`} />
        <StatTile label="Debo" value={moneyShort(iOwe)} color={t.warning} sub={`${borrowed.length} ${borrowed.length === 1 ? 'persona' : 'personas'}`} />
      </Row>
      <Row>
        <Button title="Me deben" icon="account-arrow-left" variant="secondary" small onPress={() => setForm('lent')} style={{ flex: 1 }} />
        <Button title="Debo" icon="account-arrow-right" variant="secondary" small onPress={() => setForm('borrowed')} style={{ flex: 1 }} />
        <Button title="Pago grupal" icon="account-group" variant="secondary" small onPress={() => setGroupOpen(true)} style={{ flex: 1 }} />
      </Row>

      {soon.length ? (
        <>
          <SectionTitle title="Por vencer / Vencidas" />
          <Card>
            {soon.map((d, i) => {
              const p = d.person_id ? phones.get(d.person_id) : null;
              return (
                <View key={d.id}>
                  {i > 0 ? <Divider /> : null}
                  <Row style={{ paddingVertical: 8 }}>
                    <Icon name={d.due.overdue ? 'alert-circle' : 'calendar-clock'} size={20} color={d.due.overdue ? t.danger : t.warning} />
                    <Pressable style={{ flex: 1 }} onPress={() => openMovement(d.id)}>
                      <Txt bold numberOfLines={1}>
                        {d.type === 'lent' ? `${d.person_name} te debe` : `Le debes a ${d.person_name}`} {money(debtLeft(d))}
                      </Txt>
                      <Txt variant="caption" color={d.due.overdue ? t.danger : t.warning}>
                        {debtLabel(d)} · {d.due.label} ({d.due_date})
                      </Txt>
                    </Pressable>
                    {d.type === 'lent' && p?.phone ? <Button title="Recordar" icon="whatsapp" small variant="secondary" onPress={() => remind(d)} /> : null}
                  </Row>
                </View>
              );
            })}
          </Card>
        </>
      ) : null}

      {data.debts.length === 0 ? (
        <Card>
          <Empty icon="handshake-outline" title="Sin deudas pendientes" text='Registra un préstamo con "Me deben" o reparte una cuenta con "Pago grupal".' />
        </Card>
      ) : (
        <>
          {section('Me deben', lent, t.info, 'Nadie te debe.')}
          {section('Debo', borrowed, t.warning, 'No le debes a nadie.')}
        </>
      )}

      <MovementForm visible={form !== null} onClose={() => setForm(null)} initial={{ type: form ?? 'lent' }} />
      <GroupForm visible={groupOpen} onClose={() => setGroupOpen(false)} onSaved={(id) => openMovement(id)} />
      <AbonoSheet debt={abonar} onClose={() => setAbonar(null)} />
    </Screen>
  );
}
