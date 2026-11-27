import { useSQLiteContext } from 'expo-sqlite';
import { useEffect, useState } from 'react';
import { Alert, Pressable, View } from 'react-native';

import { createPocketMove, listPockets } from '@/db/repo';
import type { Pocket } from '@/db/types';
import { useBump } from '@/hooks/use-data';
import { useTheme } from '@/hooks/use-theme';
import { money, norm, todayKey } from '@/lib/format';

import { Divider, Icon, IconCircle, Row, Sheet, Txt } from './ui';

export type DesignateSource = {
  amount: number;
  /** Texto del movimiento (concepto o categoría) para el concepto del traslado. */
  label: string;
  card_id?: number | null;
};

/** Bolsillo más probable para un movimiento: el de su tarjeta o el que se llama como la obligación. */
export function suggestedPocket(pockets: Pocket[], src: DesignateSource): Pocket | null {
  if (src.card_id) {
    const byCard = pockets.find((p) => p.card_id === src.card_id);
    if (byCard) return byCard;
  }
  const text = norm(src.label);
  if (!text) return null;
  return (
    pockets.find((p) => {
      const names = [p.name, p.recurring_name, p.card_name].filter(Boolean).map((n) => norm(n!));
      return names.some((n) => n.length >= 2 && (text.includes(n) || n.includes(text)));
    }) ?? null
  );
}

/** Designa el mismo monto de un movimiento a un bolsillo con un toque. */
export function DesignateSheet({ source, onClose, onDone }: { source: DesignateSource | null; onClose: () => void; onDone?: (pocket: Pocket) => void }) {
  return source ? <Inner source={source} onClose={onClose} onDone={onDone} /> : null;
}

function Inner({ source, onClose, onDone }: { source: DesignateSource; onClose: () => void; onDone?: (pocket: Pocket) => void }) {
  const db = useSQLiteContext();
  const bump = useBump();
  const t = useTheme();
  const [pockets, setPockets] = useState<Pocket[] | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    listPockets(db).then((ps) => alive && setPockets(ps));
    return () => {
      alive = false;
    };
  }, [db]);

  const suggested = pockets ? suggestedPocket(pockets, source) : null;
  const ordered = pockets ? [...pockets].sort((a, b) => (a.id === suggested?.id ? -1 : b.id === suggested?.id ? 1 : 0)) : [];

  async function designate(p: Pocket) {
    if (busy) return;
    setBusy(true);
    try {
      await createPocketMove(db, {
        pocket_id: p.id,
        type: 'pocket_in',
        amount: source.amount,
        concept: source.label ? `Designado: ${source.label}` : 'Designado',
        date: todayKey(),
        external: false,
      });
      bump();
      onDone?.(p);
      onClose();
    } catch (e) {
      Alert.alert('No se pudo designar', (e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet visible onClose={onClose} title={`Designar ${money(source.amount)}`}>
      <Txt variant="small" muted>
        Toca el bolsillo: el valor sale del saldo libre y queda apartado ahí.
      </Txt>
      {pockets && pockets.length === 0 ? <Txt muted>Aún no tienes bolsillos. Créalos en la pestaña Bolsillos.</Txt> : null}
      <View>
        {ordered.map((p, i) => (
          <View key={p.id}>
            {i > 0 ? <Divider /> : null}
            <Pressable onPress={() => designate(p)} disabled={busy} style={({ pressed }) => ({ opacity: pressed || busy ? 0.6 : 1, paddingVertical: 10 })}>
              <Row>
                <IconCircle icon="piggy-bank-outline" color={p.card_color ?? t.info} size={36} />
                <View style={{ flex: 1 }}>
                  <Txt bold>{p.name}</Txt>
                  <Txt variant="caption" muted>
                    {money(p.balance)} → {money(p.balance + source.amount)}
                  </Txt>
                </View>
                {p.id === suggested?.id ? (
                  <Txt variant="caption" bold color={t.primary}>
                    Sugerido
                  </Txt>
                ) : null}
                <Icon name="chevron-right" color={t.textSecondary} />
              </Row>
            </Pressable>
          </View>
        ))}
      </View>
    </Sheet>
  );
}
