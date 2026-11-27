// Fotos y PDFs de un movimiento (facturas, recibos). Se guardan con persistImage en la tabla attachments.

import * as DocumentPicker from 'expo-document-picker';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { Alert, Linking, Pressable, View } from 'react-native';

import { useTheme } from '@/hooks/use-theme';

import { Button, Icon, Row, Txt } from './ui';

export const isPdf = (uri: string) => uri.toLowerCase().split('?')[0].endsWith('.pdf');

/** Abre el selector: cámara, galería o PDF. Devuelve los URIs temporales a guardar. */
export async function pickAttachments(source: 'camera' | 'gallery' | 'pdf'): Promise<string[]> {
  if (source === 'pdf') {
    const r = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: true });
    return r.canceled ? [] : r.assets.map((a) => a.uri);
  }
  const fromCamera = source === 'camera';
  const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) {
    Alert.alert('Permiso necesario', fromCamera ? 'Activa el permiso de cámara.' : 'Activa el permiso de fotos.');
    return [];
  }
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: 'images', quality: 0.7 };
  const res = fromCamera
    ? await ImagePicker.launchCameraAsync(opts)
    : await ImagePicker.launchImageLibraryAsync({ ...opts, allowsMultipleSelection: true, selectionLimit: 10 });
  return res.canceled ? [] : res.assets.map((a) => a.uri);
}

export function openAttachment(uri: string, onImage: (uri: string) => void) {
  if (!isPdf(uri)) return onImage(uri);
  Linking.openURL(uri).catch(() => Alert.alert('No se pudo abrir el PDF', 'Está guardado en la app; se sube con la copia al servidor.'));
}

export function AttachmentThumb({ uri, size = 76, onPress, onRemove }: { uri: string; size?: number; onPress?: () => void; onRemove?: () => void }) {
  const t = useTheme();
  return (
    <View>
      <Pressable onPress={onPress} disabled={!onPress}>
        {isPdf(uri) ? (
          <View style={{ width: size, height: size, borderRadius: 10, backgroundColor: t.backgroundElement, alignItems: 'center', justifyContent: 'center', gap: 2 }}>
            <Icon name="file-pdf-box" size={size / 2.2} color={t.danger} />
            <Txt variant="caption" muted>
              PDF
            </Txt>
          </View>
        ) : (
          <Image source={{ uri }} style={{ width: size, height: size, borderRadius: 10 }} contentFit="cover" />
        )}
      </Pressable>
      {onRemove ? (
        <Pressable onPress={onRemove} style={{ position: 'absolute', top: -6, right: -6, backgroundColor: t.danger, borderRadius: 12, padding: 2 }}>
          <Icon name="close" size={16} color="#fff" />
        </Pressable>
      ) : null}
    </View>
  );
}

/** Botones Cámara / Galería / PDF y las miniaturas de lo elegido. */
export function AttachmentPicker({
  items,
  onAdd,
}: {
  items: { key: string; uri: string; remove: () => void }[];
  onAdd: (uris: string[]) => void;
}) {
  return (
    <View style={{ gap: 8 }}>
      <Row style={{ flexWrap: 'wrap' }}>
        <Button title="Cámara" icon="camera" variant="secondary" small onPress={async () => onAdd(await pickAttachments('camera'))} />
        <Button title="Galería" icon="image-multiple" variant="secondary" small onPress={async () => onAdd(await pickAttachments('gallery'))} />
        <Button title="PDF" icon="file-pdf-box" variant="secondary" small onPress={async () => onAdd(await pickAttachments('pdf'))} />
      </Row>
      {items.length ? (
        <Row style={{ flexWrap: 'wrap' }}>
          {items.map((img) => (
            <AttachmentThumb key={img.key} uri={img.uri} onRemove={img.remove} />
          ))}
        </Row>
      ) : null}
    </View>
  );
}
