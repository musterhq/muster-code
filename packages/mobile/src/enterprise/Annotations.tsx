import {useLayoutEffect, useRef, useState} from 'react';
import {ActivityIndicator, Text, TextInput, View} from 'react-native';
import {Button} from '../components/Button';
import {useTheme} from '../theme';
import type {EnterpriseSession, Row} from './session';
import {useStyles} from './ui';

const formats = {pdf: 'PDF', xlsx: 'Excel', docx: 'Word', pptx: 'PowerPoint'};
type Format = keyof typeof formats;
type Props = {
  session: EnterpriseSession;
  workspace: string;
  document: string;
  preferred?: string;
  ready: boolean;
};

// Mounted for one exact document. The preview rechecks access on foreground and on each policy refresh.
export function Annotations({session, workspace, document, preferred, ready}: Props) {
  const s = useStyles(),
    c = useTheme();
  const [notes, setNotes] = useState<Row[]>([]),
    [body, setBody] = useState(''),
    [error, setError] = useState(false);
  const [format, setFormat] = useState<Format>(
    preferred === 'xlsx' || preferred === 'docx' || preferred === 'pptx' ? preferred : 'pdf',
  );
  const [numbered, setNumbered] = useState(false),
    [position, setPosition] = useState('1');
  const [busy, setBusy] = useState(false),
    [confirm, setConfirm] = useState('');
  const unit = format === 'pdf' ? 'Page' : format === 'pptx' ? 'Slide' : 'Row';
  const valid = !numbered || /^[1-9]\d{0,6}$/.test(position);
  const generation = useRef(0);
  async function request(method: 'annotations' | 'annotate' | 'deleteAnnotation', fields: Row = {}) {
    const current = ++generation.current;
    setError(false);
    if (method === 'annotations') setNotes([]);
    setBusy(true);
    try {
      const rows = await session.rows(method, workspace, {document, ...fields});
      if (current !== generation.current) return;
      setNotes(rows);
      setConfirm('');
      if (method === 'annotate') setBody('');
    } catch {
      if (current === generation.current) {
        setNotes([]);
        setError(true);
      }
    } finally {
      if (current === generation.current) setBusy(false);
    }
  }
  useLayoutEffect(() => {
    if (ready) void request('annotations');
    return () => {
      generation.current++;
    };
  }, [ready, session, document, workspace]);
  if (!ready) return null;
  return (
    <View style={s.card}>
      <Text style={s.heading}>Private notes</Text>
      <Text style={s.sub}>Only you can see these notes. They stay out of exported files.</Text>
      <View style={s.row}>
        {(Object.keys(formats) as Format[]).map((value) => (
          <Button
            small
            key={value}
            kind={format === value ? 'tint' : 'secondary'}
            label={formats[value]}
            disabled={busy}
            onPress={() => {
              setFormat(value);
              setNumbered(false);
              setPosition('1');
            }}
          />
        ))}
      </View>
      {format !== 'docx' ? (
        <View style={s.row}>
          <Button
            small
            label="Document"
            disabled={busy}
            kind={!numbered ? 'tint' : 'secondary'}
            onPress={() => setNumbered(false)}
          />
          <Button
            small
            label={unit}
            disabled={busy}
            kind={numbered ? 'tint' : 'secondary'}
            onPress={() => setNumbered(true)}
          />
          {numbered ? (
            <TextInput
              accessibilityLabel={unit + ' number'}
              value={position}
              onChangeText={setPosition}
              maxLength={7}
              editable={!busy}
              keyboardType="number-pad"
              style={[s.field, {width: 86, minHeight: 40, paddingVertical: 6}]}
            />
          ) : null}
        </View>
      ) : null}
      <TextInput
        style={s.field}
        multiline
        accessibilityLabel="Private document note"
        placeholder="Write a private note"
        placeholderTextColor={c.muted}
        editable={!busy}
        maxLength={1000}
        value={body}
        onChangeText={setBody}
      />
      <View style={s.row}>
        <Button
          small
          kind="tint"
          label="Add note"
          icon="plus"
          disabled={busy || !body.trim() || !valid}
          onPress={() =>
            void request('annotate', {
              body: body.trim(),
              format,
              anchor: numbered ? unit + ' ' + position : 'Document',
            })
          }
        />
        {busy ? <ActivityIndicator /> : null}
      </View>
      {error ? (
        <>
          <Text accessibilityRole="alert" style={s.error}>
            Couldn’t update your notes. Check your access and try again.
          </Text>
          <Button small label="Refresh notes" onPress={() => void request('annotations')} />
        </>
      ) : null}
      {notes.map((row) => (
        <View key={row.id} style={{gap: 6, borderTopWidth: 1, borderTopColor: c.border, paddingTop: 12}}>
          <Text style={s.sub}>
            {[row.format.toUpperCase(), row.anchor, row.creation.slice(0, 16)].filter(Boolean).join(' · ')}
          </Text>
          <Text style={s.body} selectable>
            {row.body}
          </Text>
          <View style={s.row}>
            {confirm === row.id ? (
              <>
                <Button
                  small
                  disabled={busy}
                  kind="danger"
                  label="Confirm delete"
                  onPress={() => void request('deleteAnnotation', {note: row.id})}
                />
                <Button small disabled={busy} label="Cancel" onPress={() => setConfirm('')} />
              </>
            ) : (
              <Button
                small
                disabled={busy}
                kind="plain"
                label="Delete note"
                onPress={() => setConfirm(row.id)}
              />
            )}
          </View>
        </View>
      ))}
    </View>
  );
}
