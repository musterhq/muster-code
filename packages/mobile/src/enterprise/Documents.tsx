import {Annotations} from './Annotations';
import {useLayoutEffect, useRef, useState} from 'react';
import {ActivityIndicator, Modal, ScrollView, Text, TextInput, useWindowDimensions, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {File, Paths} from 'expo-file-system';
import {randomUUID} from 'expo-crypto';
import {shareAsync} from 'expo-sharing';
import {Button} from '../components/Button';
import {useTheme} from '../theme';
import type {EnterpriseSession, ExportFormat, Row, Space} from './session';
import {Choice, useStyles} from './ui';

export type Reference = {id: string; title: string; format?: string; doctype?: string};
type Preview = Awaited<ReturnType<EnterpriseSession['preview']>>;
const formats = {
  pdf: 'application/pdf',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};
// Clean up interrupted native shares after process termination. Never touch personal attachments.
export function cleanInterruptedExports() {
  try {
    for (const entry of Paths.cache.list()) {
      if (
        entry instanceof File &&
        /^muster-export-[a-f0-9-]{36}-[a-z0-9_-]+\.(pdf|xlsx|docx|pptx)$/i.test(entry.name)
      )
        entry.delete();
    }
  } catch {
    /* Cache storage can be unavailable until the device is unlocked. */
  }
}

export async function shareExport(
  result: {data: string; filename: string},
  format: ExportFormat,
  title: string,
  current: () => boolean,
) {
  if (!current()) return;
  const file = new File(Paths.cache, 'muster-export-' + randomUUID() + '-' + result.filename);
  file.create();
  try {
    await file.write(result.data, {encoding: 'base64'});
    if (current()) await shareAsync(file.uri, {mimeType: formats[format], dialogTitle: 'Export ' + title});
  } finally {
    file.delete();
  }
}

export function reference(space: Space, row?: Row): Reference | undefined {
  if (space.documents && row?.document_id)
    return {id: row.document_id, title: row.document_title || 'Document', format: row.document_format};
  if (space.records && row?.record_id && space.record_types.includes(row.record_type))
    return {id: row.record_id, title: row.record_id, doctype: row.record_type};
}
export function allowed(space: Space, item: Reference) {
  return item.doctype ? space.records && space.record_types.includes(item.doctype) : space.documents;
}
type Props = {space: Space; session: EnterpriseSession; open: (item: Reference) => void};
export function Prepare({space, session, open, order}: Props & {order: string}) {
  const s = useStyles(),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(false);
  const version = useRef(0);
  useLayoutEffect(
    () => () => {
      version.current++;
    },
    [],
  );
  async function make(kind: string) {
    if (busy) return;
    const current = ++version.current;
    setError(false);
    setBusy(kind);
    try {
      const rows = await session.rows('prepare', space.id, {order, kind});
      const item = reference(space, rows[0]);
      if (!item) throw Error();
      if (current === version.current) open(item);
    } catch {
      if (current === version.current) setError(true);
    } finally {
      if (current === version.current) setBusy('');
    }
  }
  return (
    <>
      <View style={s.row}>
        {[
          ['order', 'Prepare order'],
          ['handover', 'Prepare handover'],
          ['site', 'Prepare site schedule'],
        ].map(([kind, label]) => (
          <Button
            key={kind}
            small
            kind="tint"
            label={label}
            disabled={!!busy}
            busy={busy === kind}
            onPress={() => void make(kind)}
          />
        ))}
      </View>
      {error ? (
        <Text style={s.error}>Couldn’t prepare this document. Check your access and try again.</Text>
      ) : null}
    </>
  );
}

export function Records({space, session, open}: Props) {
  const s = useStyles(),
    c = useTheme();
  const [type, select] = useState(space.record_types[0]),
    [query, setQuery] = useState(''),
    [search, setSearch] = useState('');
  const [rows, setRows] = useState<Row[]>(),
    [error, setError] = useState(false);
  const doctype = space.record_types.includes(type) ? type : space.record_types[0];
  useLayoutEffect(() => {
    let active = true;
    setError(false);
    if (!space.record_types.includes(type)) {
      select(doctype);
      setSearch('');
      setQuery('');
      setRows(undefined);
      return;
    }
    void session.rows('records', space.id, {doctype, query: search}).then(
      (data) => {
        if (active) setRows(data);
      },
      () => {
        if (active) {
          setRows(undefined);
          setError(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [space, doctype, type, search, session]);
  return (
    <>
      <View style={s.row}>
        {space.record_types.map((value) => (
          <Button
            small
            key={value}
            label={value}
            kind={doctype === value ? 'tint' : 'secondary'}
            onPress={() => {
              if (value !== doctype) {
                select(value);
                setQuery('');
                setSearch('');
                setRows(undefined);
              }
            }}
          />
        ))}
      </View>
      <TextInput
        style={s.field}
        accessibilityLabel="Find a record"
        value={query}
        onChangeText={setQuery}
        maxLength={120}
        placeholder={'Find a ' + doctype}
        placeholderTextColor={c.muted}
        returnKeyType="search"
        onSubmitEditing={() => setSearch(query.trim())}
      />
      <Button label="Search records" icon="search" onPress={() => setSearch(query.trim())} />
      {error ? (
        <Text style={s.error}>Records are unavailable. Refresh to check your access.</Text>
      ) : !rows ? (
        <ActivityIndicator />
      ) : !rows.length ? (
        <Text style={s.sub}>No matching records.</Text>
      ) : (
        rows.map((row) => (
          <Choice
            key={row.name}
            icon="file"
            title={row.title || row.name}
            hint={[row.name, row.status, row.updated].filter(Boolean).join(' · ')}
            open={() => open({id: row.name, doctype, title: row.title || row.name})}
          />
        ))
      )}
    </>
  );
}

export function DocumentPane({
  space,
  open,
  session,
  item,
  close,
  ask,
}: Props & {item: Reference; close: () => void; ask?: (item: Reference) => void}) {
  const s = useStyles(),
    c = useTheme(),
    wide = useWindowDimensions().width >= 840;
  const [page, setPage] = useState(0);
  const perPage = 25;
  useLayoutEffect(() => setPage(0), [item]);
  const [data, setData] = useState<Preview>(),
    [error, setError] = useState(''),
    [sharing, setSharing] = useState('');
  const generation = useRef(0);
  useLayoutEffect(() => {
    const current = ++generation.current;
    setData(undefined);
    setError('');
    setSharing('');
    void session.preview(space.id, item.id, item.doctype).then(
      (result) => {
        if (generation.current === current) {
          setPage((old) => Math.min(old, Math.max(0, Math.ceil(result.values.length / perPage) - 1)));
          setData(result);
        }
      },
      () => {
        if (generation.current === current)
          setError('This preview is unavailable. Check your access and try again.');
      },
    );
    return () => {
      generation.current++;
    };
  }, [space, item, session]);
  async function share(format: keyof typeof formats) {
    if (!data || sharing || item.doctype || !space.documents) return;
    const current = generation.current;
    setSharing(format);
    setError('');
    try {
      const result = await session.exportFile(space.id, item.id, format);
      if (current !== generation.current) return;
      await shareExport(result, format, data.title, () => current === generation.current);
    } catch {
      if (current === generation.current) {
        setData(undefined);
        setError('Couldn’t export this document. Reopen it to check your access.');
      }
    } finally {
      if (current === generation.current) setSharing('');
    }
  }
  const body = (
    <View style={{flex: 1, backgroundColor: c.background}}>
      <View style={[s.row, {paddingHorizontal: 16, paddingVertical: 10, justifyContent: 'space-between'}]}>
        <Text style={s.heading}>{item.doctype || 'Document'}</Text>
        <Button small label="Close preview" icon="x" kind="plain" onPress={close} />
      </View>
      <ScrollView contentContainerStyle={s.content}>
        {error ? (
          <Text accessibilityRole="alert" style={s.error}>
            {error}
          </Text>
        ) : null}
        {!data && !error ? <ActivityIndicator /> : null}
        {data ? (
          <>
            <Text style={s.title}>{data.title}</Text>
            <Text style={s.sub}>{[data.subtitle, data.status, data.updated].filter(Boolean).join(' · ')}</Text>
            {item.doctype && data.editor ? (
              <EditRecord
                key={JSON.stringify([space.id, item.doctype, item.id])}
                workspace={space.id}
                session={session}
                name={item.id}
                kind={item.doctype}
                data={data}
                refresh={setData}
              />
            ) : null}
            {item.doctype === 'Daily brief' ? (
              <View style={{gap: 8}}>
                {!data.values.length && <Text style={s.sub}>Nothing to follow up</Text>}
                {data.values.map(([kind, id, title, date, status]) =>
                  space.record_types.includes(kind) ? (
                    <Choice
                      key={kind + id}
                      icon="file"
                      title={title}
                      hint={[kind, id, status, date.slice(0, 10)].filter(Boolean).join(' · ')}
                      open={() => open({id, title, doctype: kind})}
                    />
                  ) : null,
                )}
              </View>
            ) : (
              <ScrollView horizontal style={{backgroundColor: c.surface, borderRadius: 16}}>
                <View>
                  {[data.columns, ...data.values.slice(page * perPage, (page + 1) * perPage)].map(
                    (row, index) => (
                      <View
                        key={index}
                        style={{
                          flexDirection: 'row',
                          backgroundColor: index === 0 ? c.accentTint : index % 2 ? c.surface : c.raised,
                        }}
                      >
                        {row.map((cell, col) => (
                          <Text
                            key={col}
                            selectable
                            style={[index === 0 ? s.heading : s.body, {width: 160, padding: 12}]}
                          >
                            {cell}
                          </Text>
                        ))}
                      </View>
                    ),
                  )}
                </View>
              </ScrollView>
            )}
            {item.doctype !== 'Daily brief' && data.values.length > perPage ? (
              <View style={s.row}>
                <Button small label="Previous" disabled={page === 0} onPress={() => setPage(page - 1)} />
                <Text style={s.sub}>
                  {page + 1} of {Math.ceil(data.values.length / perPage)}
                </Text>
                <Button
                  small
                  label="Next"
                  disabled={(page + 1) * perPage >= data.values.length}
                  onPress={() => setPage(page + 1)}
                />
              </View>
            ) : null}
            {space.drawings && item.doctype && item.doctype !== 'Daily brief' ? (
              <DrawingFiles
                key={JSON.stringify([space.id, item.doctype, item.id])}
                session={session}
                workspace={space.id}
                doctype={item.doctype}
                id={item.id}
              />
            ) : null}
            {ask && space.agent && item.doctype && item.doctype !== 'Daily brief' && allowed(space, item) ? (
              <Button small label="Ask in chat" icon="chats" kind="tint" onPress={() => ask(item)} />
            ) : null}
            {data.footer ? <Text style={s.sub}>{data.footer}</Text> : null}
            {!item.doctype ? (
              <View style={s.row}>
                {(Object.keys(formats) as Array<keyof typeof formats>).map((format) => (
                  <Button
                    small
                    key={format}
                    label={'Export ' + format.toUpperCase()}
                    kind="tint"
                    busy={sharing === format}
                    disabled={!!sharing}
                    onPress={() => void share(format)}
                  />
                ))}
              </View>
            ) : null}
          </>
        ) : null}
        {!error && !item.doctype && space.documents && space.annotations ? (
          <Annotations
            key={JSON.stringify([space.id, item.id])}
            session={session}
            workspace={space.id}
            document={item.id}
            preferred={item.format}
            ready={!!data}
          />
        ) : null}
      </ScrollView>
    </View>
  );
  if (wide)
    return (
      <View testID="document-pane" style={{flex: 1, borderLeftWidth: 1, borderLeftColor: c.border}}>
        {body}
      </View>
    );
  return (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={close}>
      <SafeAreaView testID="document-sheet" style={s.screen}>
        {body}
      </SafeAreaView>
    </Modal>
  );
}

function DrawingFiles({
  workspace,
  session,
  doctype,
  id,
}: {
  workspace: string;
  session: EnterpriseSession;
  doctype: string;
  id: string;
}) {
  const s = useStyles();
  const [files, setFiles] = useState<Row[]>([]),
    [error, setError] = useState(false),
    [busy, setBusy] = useState('');
  const generation = useRef(0),
    preview = useRef<File | undefined>(undefined);
  useLayoutEffect(() => {
    const current = ++generation.current;
    void session.rows('attachments', workspace, {doctype, record: id}).then(
      (rows) => {
        if (current === generation.current) setFiles(rows);
      },
      () => {
        if (current === generation.current) setError(true);
      },
    );
    return () => {
      generation.current++;
      preview.current?.delete();
      preview.current = undefined;
    };
  }, [workspace, session, doctype, id]);
  async function open(row: Row) {
    if (busy) return;
    setBusy(row.id);
    setError(false);
    const current = generation.current;
    let file: File | undefined;
    try {
      const result = await session.drawing(workspace, doctype, id, row.id);
      if (current !== generation.current) return;
      file = new File(Paths.cache, 'muster-export-' + randomUUID() + '-' + result.filename);
      file.create();
      await file.write(result.data, {encoding: 'base64'});
      if (current !== generation.current) return;
      await file.preview({mimeType: formats.pdf, title: row.title});
      if (current !== generation.current) return;
      // Android returns as soon as it hands off the URI. Retain it only while this record is open.
      preview.current?.delete();
      preview.current = file;
      file = undefined;
    } catch {
      if (current === generation.current) setError(true);
    } finally {
      file?.delete();
      if (current === generation.current) setBusy('');
    }
  }
  return (
    <>
      {files.length ? <Text style={s.heading}>PDF attachments</Text> : null}
      {files.map((row) => (
        <Button
          key={row.id}
          label={'Open ' + row.title}
          icon="file"
          kind="tint"
          busy={busy === row.id}
          disabled={!!busy}
          onPress={() => void open(row)}
        />
      ))}
      {error ? (
        <Text style={s.error}>Can’t open the attached PDF. Check your access and PDF viewer.</Text>
      ) : null}
    </>
  );
}

type EditField = {
  key: string;
  label: string;
  type: string;
  value: string;
  required: boolean;
  options: string[];
  limit: number;
};
function EditRecord({
  workspace,
  session,
  kind,
  name,
  data,
  refresh,
}: {
  workspace: string;
  session: EnterpriseSession;
  kind: string;
  name: string;
  data: Preview;
  refresh: (p: Preview) => void;
}) {
  const s = useStyles();
  const fields: EditField[] = JSON.parse(data.editor || '[]');
  const [changes, setChanges] = useState<Row>();
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  if (!fields.length) return null;
  async function save() {
    if (!changes || saving) return;
    let saved = false;
    setSaving(true);
    setNotice('');
    try {
      const result = await session.updateRecord(workspace, kind, name, data.updated, changes);
      if (!active.current) return;
      setNotice(result.notice);
      if (!result.saved) return;
      saved = true;
      setChanges(undefined);
      const fresh = await session.preview(workspace, name, kind);
      if (active.current) refresh(fresh);
    } catch {
      if (active.current)
        setNotice(
          saved
            ? 'Saved. Reopen the record to see the latest version.'
            : 'Couldn’t confirm the change. Reopen the record before trying again.',
        );
    } finally {
      if (active.current) setSaving(false);
    }
  }
  return (
    <View style={{gap: 10}}>
      {changes ? (
        <>
          {fields.map((f) => {
            const value = changes[f.key] ?? f.value;
            const change = (text: string) => setChanges({...changes, [f.key]: text});
            return (
              <View key={f.key} style={{gap: 6}}>
                <Text style={s.sub}>
                  {f.label}
                  {f.required ? ' *' : ''}
                </Text>
                {f.type === 'Select' ? (
                  <View style={[s.row, {flexWrap: 'wrap'}]}>
                    {f.options.map((o) => (
                      <Button
                        key={o}
                        small
                        disabled={saving}
                        kind={o === value ? 'primary' : 'secondary'}
                        label={o || 'Clear'}
                        onPress={() => change(o)}
                      />
                    ))}
                  </View>
                ) : (
                  <TextInput
                    style={s.field}
                    accessibilityLabel={f.label}
                    value={value}
                    editable={!saving}
                    maxLength={f.limit}
                    onChangeText={change}
                    placeholder={f.type === 'Date' ? 'YYYY-MM-DD' : undefined}
                  />
                )}
              </View>
            );
          })}
          <Button
            label="Save changes"
            kind="primary"
            busy={saving}
            disabled={!Object.keys(changes).length}
            onPress={() => void save()}
          />
          <Button
            label="Cancel"
            kind="plain"
            disabled={saving}
            onPress={() => {
              setNotice('');
              setChanges(undefined);
            }}
          />
        </>
      ) : (
        <Button
          label="Edit details"
          kind="tint"
          disabled={saving}
          onPress={() => {
            setChanges({});
            setNotice('');
          }}
        />
      )}
      {!!notice && (
        <Text accessibilityLiveRegion="polite" style={s.sub}>
          {notice}
        </Text>
      )}
    </View>
  );
}
