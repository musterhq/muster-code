import {KeyboardFit} from '../components/KeyboardFit';
import {useLayoutEffect, useRef, useState} from 'react';
import {ActivityIndicator, Alert, Modal, ScrollView, Text, TextInput, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {Button} from '../components/Button';
import {useTheme} from '../theme';
import {shareExport} from './Documents';
import type {EnterpriseSession, ExportFormat, Row} from './session';
import {Choice, useStyles} from './ui';

const types: Record<string, string> = {
  letter: 'Letter',
  report: 'Report',
  minutes: 'Minutes',
  email: 'Unsent email',
  slides: 'Slides',
  sheet: 'Worksheet',
};
type Props = {workspace: string; session: EnterpriseSession; rows: Row[]; refresh: () => void};
const blank = (kind: string): Row => ({
  id: '',
  kind,
  base: '',
  title: '',
  recipient: '',
  body: '',
  remarks: '',
  updated: '',
});
export function Drafts({workspace, session, rows, refresh}: Props) {
  const s = useStyles(),
    [selected, setSelected] = useState<Row>();
  return (
    <>
      <Text style={s.heading}>Private drafts</Text>
      <Text style={s.sub}>
        Only you can see these drafts. Saving keeps earlier versions and never sends a message.
      </Text>
      <View style={s.row}>
        {['letter', 'report', 'minutes', 'email'].map((kind) => (
          <Button
            key={kind}
            label={'New ' + types[kind].toLowerCase()}
            small
            kind={kind === 'letter' ? 'tint' : 'secondary'}
            onPress={() => setSelected(blank(kind))}
          />
        ))}
      </View>
      {rows.map((row) => (
        <Choice
          key={row.id}
          icon="file"
          title={row.title}
          hint={types[row.kind] + ' · ' + row.updated.slice(0, 16)}
          open={() => setSelected(row)}
        />
      ))}
      {selected ? (
        <Editor
          workspace={workspace}
          session={session}
          initial={selected}
          close={() => {
            setSelected(undefined);
            refresh();
          }}
        />
      ) : null}
    </>
  );
}

function Editor({
  workspace,
  session,
  initial,
  close,
}: Pick<Props, 'workspace' | 'session'> & {initial: Row; close: () => void}) {
  const s = useStyles(),
    c = useTheme();
  const [draft, setDraft] = useState(initial),
    [dirty, setDirty] = useState(false),
    [history, setHistory] = useState<Row[]>(),
    [past, setPast] = useState(false);
  const [loading, setLoading] = useState(!!initial.id),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const generation = useRef(0);
  const structured = draft.kind === 'slides' || draft.kind === 'sheet';
  const formats: ExportFormat[] = [
    'pdf',
    draft.kind === 'slides' ? 'pptx' : draft.kind === 'sheet' ? 'xlsx' : 'docx',
  ];
  async function run(work: (active: () => boolean) => Promise<void>, message: string) {
    const current = ++generation.current;
    const active = () => generation.current === current;
    setError('');
    setBusy(true);
    try {
      await work(active);
    } catch {
      if (active()) setError(message);
    } finally {
      if (active()) setBusy(false);
    }
  }
  function load(revision = '') {
    setLoading(true);
    return run(async (active) => {
      const [row] = await session.rows('loadDraft', workspace, {draft: draft.id, revision});
      if (!row || row.id !== draft.id || (revision && row.base !== revision)) throw Error();
      if (active()) {
        setDraft(row);
        setPast(!!revision);
        setHistory(undefined);
        setDirty(false);
        setLoading(false);
      }
    }, 'Couldn’t load this version. Reopen the draft to check access.');
  }
  useLayoutEffect(() => {
    if (initial.id) void load();
    return () => {
      generation.current++;
    };
  }, []);
  function leave() {
    if (!dirty) return close();
    Alert.alert('Discard unsaved changes?', 'Your saved versions will stay in the workspace.', [
      {text: 'Keep editing', style: 'cancel'},
      {text: 'Discard', style: 'destructive', onPress: close},
    ]);
  }
  function field(key: string, label: string, limit: number, multiline = false) {
    return (
      <View style={{gap: 6}}>
        <Text style={s.sub}>{label}</Text>
        <TextInput
          accessibilityLabel={label}
          style={[s.field, key === 'body' && {minHeight: 180, maxHeight: 340, textAlignVertical: 'top'}]}
          multiline={multiline}
          value={draft[key]}
          editable={!busy}
          maxLength={limit}
          placeholder={key === 'body' ? 'Write your draft…' : label}
          placeholderTextColor={c.muted}
          onChangeText={(value) => {
            setDraft({...draft, [key]: value});
            setDirty(true);
            setError('');
          }}
        />
      </View>
    );
  }
  function save() {
    void run(async (active) => {
      const {kind, title, recipient, body, remarks, id, base} = draft;
      const [saved] = await session.rows('saveDraft', workspace, {
        kind,
        title: title.trim(),
        recipient,
        body,
        remarks,
        draft: id,
        base,
      });
      if (!saved || (id && saved.id !== id)) throw Error();
      if (active()) {
        setDraft(saved);
        setDirty(false);
      }
    }, 'Couldn’t save. Check your connection or reopen the latest version if this draft changed elsewhere.');
  }
  function versions() {
    void run(async (active) => {
      const revisions = await session.rows('draftHistory', workspace, {draft: draft.id});
      if (revisions.some((row) => row.id !== draft.id)) throw Error();
      if (active()) setHistory(revisions);
    }, 'Couldn’t load version history.');
  }
  function share(format: ExportFormat) {
    void run(async (active) => {
      const file = await session.exportDraft(workspace, draft.id, draft.base, format);
      await shareExport(file, format, draft.title, active);
    }, 'Couldn’t export this version. Reopen the draft and try again.');
  }
  return (
    <Modal visible presentationStyle="pageSheet" animationType="slide" onRequestClose={leave}>
      <SafeAreaView style={s.screen}>
        <KeyboardFit style={{flex: 1}}>
          <ScrollView contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
            <View style={[s.row, {justifyContent: 'space-between'}]}>
              <Text style={s.heading}>{history ? 'Version history' : types[draft.kind]}</Text>
              <Button small label="Close draft" kind="plain" onPress={leave} />
            </View>
            {error ? (
              <Text accessibilityRole="alert" style={s.error}>
                {error}
              </Text>
            ) : null}
            {busy ? <ActivityIndicator /> : null}
            {loading ? null : history ? (
              <>
                <Button small label="Latest version" onPress={() => void load()} />
                {history.map((version, i) => (
                  <Choice
                    key={version.base}
                    title={'Version ' + (history.length - i)}
                    hint={version.updated.slice(0, 16) + ' · ' + version.title}
                    icon="file"
                    open={() => void load(version.base)}
                  />
                ))}
              </>
            ) : (
              <>
                {past || structured ? (
                  <View style={s.card}>
                    <Text style={s.title}>{draft.title}</Text>
                    {draft.recipient ? <Text style={s.sub}>{draft.recipient}</Text> : null}
                    {structured ? (
                      <StructuredPreview draft={draft} />
                    ) : (
                      <Text selectable style={s.body}>
                        {draft.body}
                      </Text>
                    )}
                    {draft.remarks ? <Text style={s.sub}>{draft.remarks}</Text> : null}
                    {past ? <Button label="Latest version" onPress={() => void load()} /> : null}
                  </View>
                ) : (
                  <>
                    {field('title', 'Draft title', 140)}
                    {field('recipient', 'Recipient', 500)}
                    {field('body', 'Draft body', 50000, true)}
                    {field('remarks', 'Private remarks', 4000, true)}
                    <Button
                      label="Save draft"
                      kind="primary"
                      disabled={busy || !dirty || !draft.title.trim()}
                      onPress={save}
                    />
                  </>
                )}
                {draft.id ? (
                  <>
                    <Text style={s.sub}>
                      {dirty
                        ? 'Save changes to export or open history.'
                        : 'Saved ' + draft.updated.slice(0, 16)}
                    </Text>
                    <View style={s.row}>
                      <Button small label="Version history" disabled={busy || dirty} onPress={versions} />
                      {formats.map((format) => (
                        <Button
                          small
                          key={format}
                          label={'Export ' + format.toUpperCase()}
                          kind="tint"
                          disabled={busy || dirty}
                          onPress={() => share(format)}
                        />
                      ))}
                    </View>
                  </>
                ) : null}
              </>
            )}
          </ScrollView>
        </KeyboardFit>
      </SafeAreaView>
    </Modal>
  );
}

function StructuredPreview({draft}: {draft: Row}) {
  const s = useStyles();
  try {
    const data: unknown = JSON.parse(draft.body);
    if (!Array.isArray(data)) throw Error();
    if (draft.kind === 'slides')
      return (
        <>
          {data.map((slide, i) => {
            if (typeof slide?.title !== 'string' || typeof slide.body !== 'string') throw Error();
            return (
              <View key={i} style={s.card}>
                <Text style={s.heading}>{slide.title}</Text>
                <Text style={s.body}>{slide.body}</Text>
              </View>
            );
          })}
        </>
      );
    return (
      <ScrollView horizontal>
        <View>
          {data.map((row, i) => {
            if (!Array.isArray(row) || row.some((cell) => typeof cell !== 'string')) throw Error();
            return (
              <View key={i} style={{flexDirection: 'row'}}>
                {row.map((cell, j) => (
                  <Text key={j} style={[i === 0 ? s.heading : s.body, {width: 140, padding: 8}]}>
                    {cell}
                  </Text>
                ))}
              </View>
            );
          })}
        </View>
      </ScrollView>
    );
  } catch {
    return <Text style={s.sub}>Preview unavailable. Open this version in the desktop app.</Text>;
  }
}
