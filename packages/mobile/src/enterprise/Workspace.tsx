import {Inbox} from './Inbox';
import {Drafts} from './Drafts';
import {Portrait} from './Portrait';
import {
  DocumentPane,
  Prepare,
  Records,
  reference,
  allowed as allowedDocument,
  type Reference,
} from './Documents';
import {Connections} from './Connections';
import {useEffect, useRef, useState, type ComponentRef} from 'react';
import {
  ActivityIndicator,
  AppState,
  Pressable,
  RefreshControl,
  Switch,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import * as SecureStore from 'expo-secure-store';
import {Icon} from '../components/Icon';
import {randomUUID} from 'expo-crypto';
import {Button} from '../components/Button';
import {useTheme} from '../theme';
import {Choice, Compact, useStyles} from './ui';
import {tabs, type EnterpriseSession, type Home, type Row, type Space, type Tab} from './session';

const labels = {
  Team: 'Team chat',
  Private: 'My notes',
  Orders: 'Purchase orders',
  Inbox: 'Inbox',
  Drafts: 'Drafts',
  Records: 'Records',
  Agent: 'Agent',
  Memory: 'Memory',
  Connections: 'My connections',
};
const fields = {Team: 'Message the team', Private: 'Write a private note', Agent: 'Ask a question'};
type Target = {id: string; tab?: Tab; order?: string};
type Write = {method: 'mark' | 'post' | 'propose' | 'review'; args: Row};
type Props = {initial: Home; session: EnterpriseSession; signOut: () => void};

export function Workspace({initial, session, signOut}: Props) {
  const s = useStyles(),
    colors = useTheme();
  const [preferences, setPreferences] = useState(false),
    [compact, setCompact] = useState(false);
  const preferenceChanged = useRef(false);
  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(initial.preferencesKey)
      .then((value) => {
        if (active && !preferenceChanged.current) setCompact(value === '1');
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [initial.preferencesKey]);
  function toggle() {
    preferenceChanged.current = true;
    setCompact(!compact);
    void SecureStore.setItemAsync(initial.preferencesKey, compact ? '0' : '1').catch(() => {});
  }
  const [preview, setPreview] = useState<Reference>();
  const [home, setHome] = useState(initial),
    [target, setTarget] = useState<Target>();
  const [rows, setRows] = useState<Row[]>([]),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const writing = useRef(false);
  const version = useRef(0),
    running = useRef(false);
  const space = home.workspaces.find((w) => w.id === target?.id),
    tab = target?.tab;
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  async function load(next?: Target, write?: Write, refresh = false) {
    if (write && writing.current) return false;
    writing.current = !!write;
    const current = ++version.current;
    running.current = true;
    setFailed(false);
    if (!refresh) {
      setPreview(undefined);
      setTarget(next);
      setBusy(true);
      if (!write) {
        setRows([]);
        scroll.current?.scrollTo({y: 0, animated: false});
      }
    }
    try {
      const account = refresh ? await session.home() : home;
      if (current !== version.current) return false;
      const selected = account.workspaces.find((w) => w.id === next?.id);
      const allowed = selected ? tabs(selected) : [];
      const active = next?.tab && allowed.includes(next.tab) ? next.tab : allowed[0];
      const order = active === 'Orders' ? next?.order : undefined;
      if (refresh) {
        setHome(account);
        setPreview((item) =>
          item && selected && active === next?.tab && allowedDocument(selected, item) ? item : undefined,
        );
        if (!selected || active !== next?.tab) setRows([]);
        setTarget(selected ? {id: selected.id, tab: active, order} : undefined);
      }
      if (!selected || !active) return true;
      const result = write
        ? await session.rows(write.method, selected.id, write.args)
        : active === 'Inbox'
          ? await session.rows('inbox', selected.id)
          : active === 'Drafts'
            ? await session.rows('listDrafts', selected.id)
            : active === 'Records'
              ? []
              : active === 'Connections'
                ? await session.rows('connections', selected.id)
                : active === 'Orders'
                  ? await session.rows(order ? 'order' : 'orders', selected.id, order ? {order} : {})
                  : active === 'Memory'
                    ? await session.rows('lessons', selected.id)
                    : await session.rows('messages', selected.id, {visibility: active});
      if (current !== version.current) return false;
      setRows(result);
      if (active === 'Agent' && write?.method === 'post') setPreview(reference(selected, result.at(-1)));
      return true;
    } catch {
      if (current === version.current) {
        setPreview(undefined);
        setHome({...initial, workspaces: []});
        setTarget(undefined);
        setRows([]);
        setFailed(true);
      }
      return false;
    } finally {
      if (current === version.current) {
        writing.current = false;
        running.current = false;
        setBusy(false);
      }
    }
  }
  const refresh = () => {
    if (!running.current) void load(target, undefined, true);
  };
  useEffect(() => {
    const timer = setInterval(() => {
      if (!failed && AppState.currentState === 'active') refresh();
    }, 30000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [target, failed]);
  useEffect(
    () => () => {
      version.current++;
    },
    [],
  );
  const open = (w: Space, t = tabs(w)[0], order?: string) => void load({id: w.id, tab: t, order});
  return (
    <Compact.Provider value={compact}>
      <View style={{flex: 1, flexDirection: 'row'}}>
        <ScrollView
          style={{flex: 1}}
          testID="managed-workspace"
          ref={scroll}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => {
                if (running.current) return;
                setRefreshing(true);
                void load(target, undefined, true).finally(() => setRefreshing(false));
              }}
            />
          }
          contentContainerStyle={[s.content, compact && {gap: 8}]}
          keyboardShouldPersistTaps="handled"
        >
          <View style={s.row}>
            <View style={{flex: 1, minWidth: 120}}>
              <Text style={s.heading}>{home.name}</Text>
              <Text style={s.sub}>{home.user}</Text>
            </View>
            <Pressable
              accessibilityLabel="Preferences"
              accessibilityRole="button"
              accessibilityState={{expanded: preferences}}
              hitSlop={6}
              onPress={() => setPreferences(!preferences)}
              style={{width: 36, height: 44, alignItems: 'center', justifyContent: 'center'}}
            >
              <Icon name="gear" size={20} color={colors.muted} />
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh"
              disabled={busy}
              onPress={refresh}
              style={{width: 36, height: 44, alignItems: 'center', justifyContent: 'center'}}
            >
              <Icon name="refresh" size={20} color={colors.muted} />
            </Pressable>
            <Button small label="Sign out" onPress={signOut} />
          </View>
          {preferences ? (
            <View style={s.card}>
              <View style={s.row}>
                <Text style={[s.heading, {flex: 1}]}>Compact spacing</Text>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityLabel="Compact spacing"
                  accessibilityState={{checked: compact}}
                  onPress={toggle}
                  hitSlop={8}
                >
                  <Switch value={compact} pointerEvents="none" accessible={false} />
                </Pressable>
              </View>
              <Text style={s.sub}>
                Only on this phone. Your organisation manages workspace access in Frappe.
              </Text>
            </View>
          ) : null}
          {failed ? (
            <>
              <Text style={s.title}>Can’t reach your workspace</Text>
              <Text style={s.body}>Check your connection or sign in again to verify access.</Text>
              <Button label="Reconnect" kind="primary" onPress={refresh} />
            </>
          ) : !space ? (
            <>
              <Text style={s.title}>
                {home.workspaces.length ? 'Your workspaces' : 'No workspaces assigned'}
              </Text>
              {!home.workspaces.length ? (
                <Text style={s.body}>
                  Ask your administrator to add you to a workspace, then refresh here.
                </Text>
              ) : null}
              {home.workspaces.map((w) => (
                <Choice
                  key={w.id}
                  title={w.name}
                  hint={
                    w.industry ||
                    tabs(w)
                      .map((t) => labels[t])
                      .join(' · ')
                  }
                  icon="folder"
                  open={() => open(w)}
                />
              ))}
            </>
          ) : (
            <>
              <View style={s.row}>
                <Button small label="Workspaces" icon="chevL" kind="plain" onPress={() => void load()} />
              </View>
              <Text style={s.title}>{space.name}</Text>
              <View style={s.row}>
                {tabs(space).map((t) => (
                  <Button
                    small
                    key={t}
                    label={t === 'Agent' ? space.agent_name : labels[t]}
                    kind={tab === t ? 'tint' : 'secondary'}
                    onPress={() => open(space, t)}
                  />
                ))}
              </View>
              {tab === 'Agent' ? (
                <View style={s.row}>
                  <Portrait avatar={space.agent_avatar} size={40} />
                  <View style={{flex: 1, gap: 2}}>
                    <Text style={s.heading}>{space.agent_name}</Text>
                    {space.agent_description ? <Text style={s.sub}>{space.agent_description}</Text> : null}
                    {space.model ? <Text style={s.sub}>{space.model}</Text> : null}
                  </View>
                </View>
              ) : null}
              {!tab ? (
                <Text style={s.sub}>No tools assigned. Ask your administrator about access.</Text>
              ) : null}
              {busy ? <ActivityIndicator /> : null}
              {tab === 'Orders' ? (
                target?.order ? (
                  <>
                    <Button
                      label="Back to orders"
                      kind="plain"
                      icon="chevL"
                      onPress={() => open(space, 'Orders')}
                    />
                    {rows.map((order) => (
                      <View style={s.card} key={order.name}>
                        <Text style={s.heading}>{order.name}</Text>
                        <Text style={s.body}>{order.supplier}</Text>
                        <Text style={s.body}>
                          {[order.currency, order.grand_total].filter(Boolean).join(' ')}
                        </Text>
                        <Text style={s.sub}>
                          {[order.project, order.status, order.transaction_date].filter(Boolean).join(' · ')}
                        </Text>
                        {space.documents ? (
                          <Prepare space={space} session={session} order={order.name} open={setPreview} />
                        ) : null}
                      </View>
                    ))}
                  </>
                ) : (
                  rows.map((order) => (
                    <Choice
                      key={order.name}
                      title={order.name}
                      icon="file"
                      hint={order.status + ' · ' + order.transaction_date}
                      open={() => open(space, 'Orders', order.name)}
                    />
                  ))
                )
              ) : null}
              {tab === 'Orders' && !busy && !rows.length ? (
                <Text style={s.sub}>No purchase orders to show.</Text>
              ) : null}
              {tab === 'Inbox' ? (
                <Inbox
                  space={space}
                  rows={rows}
                  busy={busy}
                  open={setPreview}
                  mark={(item, read) => void load(target, {method: 'mark', args: {item, read}})}
                />
              ) : null}
              {tab === 'Drafts' ? (
                <Drafts key={space.id} workspace={space.id} rows={rows} session={session} refresh={refresh} />
              ) : null}
              {tab === 'Records' ? (
                <Records key={space.id} space={space} session={session} open={setPreview} />
              ) : null}
              {tab === 'Connections' ? (
                <Connections key={space.id} space={space} session={session} rows={rows} refresh={refresh} />
              ) : null}
              {tab === 'Memory' ? (
                <Memory
                  key={space.id}
                  reviewer={space.reviewer}
                  user={home.user}
                  rows={rows}
                  busy={busy}
                  submit={(write) => load(target, write)}
                />
              ) : null}
              {tab === 'Team' || tab === 'Private' || tab === 'Agent' ? (
                <Chat
                  key={JSON.stringify([space.id, tab])}
                  tab={tab}
                  space={space}
                  open={setPreview}
                  rows={rows}
                  busy={busy}
                  submit={(write) => load(target, write)}
                />
              ) : null}
            </>
          )}
        </ScrollView>
        {space && preview && allowedDocument(space, preview) ? (
          <DocumentPane
            open={setPreview}
            space={space}
            session={session}
            item={preview}
            close={() => setPreview(undefined)}
          />
        ) : null}
      </View>
    </Compact.Provider>
  );
}

type Panel = {rows: Row[]; busy: boolean; submit: (write: Write) => Promise<boolean>};
function Chat({
  tab,
  rows,
  busy,
  submit,
  space,
  open,
}: Panel & {tab: keyof typeof fields; space: Space; open: (item: Reference) => void}) {
  const s = useStyles(),
    c = useTheme(),
    [body, setBody] = useState('');
  const label = fields[tab];
  return (
    <>
      <Text style={s.sub}>
        {tab === 'Team'
          ? 'Everyone in this workspace can read and reply.'
          : tab === 'Private'
            ? 'Only you can read these notes.'
            : 'This conversation with your agent is private.'}
      </Text>
      {!rows.length && !busy ? (
        <Text style={s.heading}>
          {tab === 'Private' ? 'Keep a note for yourself' : 'Start a conversation'}
        </Text>
      ) : null}
      {rows.map((r, i) => {
        const item = tab === 'Agent' ? reference(space, r) : undefined;
        return (
          <View key={i} style={s.card}>
            <View style={s.row}>
              {tab === 'Agent' && r.author ? <Portrait avatar={space.agent_avatar} size={26} /> : null}
              <Text style={[s.sub, {flex: 1}]}>
                {r.author || r.owner} · {r.creation.slice(0, 16)}
              </Text>
            </View>
            <Text selectable style={s.body}>
              {r.body}
            </Text>
            {item ? (
              <Button small kind="tint" label={'Open ' + item.title} icon="file" onPress={() => open(item)} />
            ) : null}
          </View>
        );
      })}
      <TextInput
        style={s.field}
        multiline
        maxLength={4000}
        accessibilityLabel={label}
        placeholder={label}
        placeholderTextColor={c.muted}
        value={body}
        editable={!busy}
        onChangeText={setBody}
      />
      <Button
        kind="primary"
        label={tab === 'Private' ? 'Save note' : 'Send'}
        disabled={busy || !body.trim()}
        onPress={async () => {
          if (
            await submit({
              method: 'post',
              args: {visibility: tab, body: body.trim(), request_id: randomUUID()},
            })
          )
            setBody('');
        }}
      />
    </>
  );
}

function Memory({rows, busy, submit, user, reviewer}: Panel & {user: string; reviewer: boolean}) {
  const s = useStyles(),
    c = useTheme();
  const [edit, setEdit] = useState<Row>(),
    [body, setBody] = useState(''),
    [reason, setReason] = useState('');
  function start(row?: Row) {
    setEdit(row);
    setBody(row?.body ?? '');
    setReason(row?.reason ?? '');
  }
  const stale =
    !!edit?.id &&
    !rows.some(
      (row) =>
        row.id === edit.id &&
        row.base === edit.base &&
        row.status === 'Rejected' &&
        row.owner.toLowerCase() === user.toLowerCase(),
    );
  return (
    <>
      <Text style={s.sub}>
        An independent reviewer must approve each suggestion before the agent can use it. Leave out private
        details.
      </Text>
      {!edit ? (
        <Button label="Suggest a memory" kind="primary" onPress={() => start({})} />
      ) : (
        <>
          <Text style={s.heading}>{edit.id ? 'Correct your suggestion' : 'Suggest a memory'}</Text>
          {stale ? (
            <Text style={s.error}>This suggestion has changed. Cancel to see the latest version.</Text>
          ) : null}
          <TextInput
            style={s.field}
            multiline
            maxLength={4000}
            accessibilityLabel="Memory suggestion"
            placeholder="What should the agent remember?"
            placeholderTextColor={c.muted}
            value={body}
            onChangeText={setBody}
          />
          <TextInput
            style={s.field}
            multiline
            maxLength={1000}
            accessibilityLabel="Reason"
            placeholder="Why is this useful?"
            placeholderTextColor={c.muted}
            value={reason}
            onChangeText={setReason}
          />
          <Button
            label="Submit for review"
            kind="primary"
            disabled={busy || stale || !body.trim() || !reason.trim()}
            onPress={async () => {
              const args: Row = {body: body.trim(), reason: reason.trim()};
              if (edit.id) {
                args.lesson = edit.id;
                args.base = edit.base;
              }
              if (await submit({method: 'propose', args})) start();
            }}
          />
          <Button label="Cancel" kind="plain" onPress={() => start()} />
        </>
      )}
      {!rows.length && !busy ? <Text style={s.sub}>No suggestions yet.</Text> : null}
      {rows.map((row) => {
        const own = row.owner.toLowerCase() === user.toLowerCase();
        const actions =
          reviewer && !own && row.owner && row.id && row.base
            ? row.status === 'Pending'
              ? ['Approve', 'Reject']
              : row.status === 'Approved'
                ? ['Withdraw']
                : []
            : [];
        return (
          <View key={row.id} style={s.card}>
            <View style={s.row}>
              <Text style={s.heading}>{row.status}</Text>
              <Text style={s.sub}>{own ? 'You' : row.owner}</Text>
            </View>
            {row.title && row.title !== row.body ? <Text style={s.heading}>{row.title}</Text> : null}
            <Text style={s.body}>{row.body}</Text>
            <Text style={s.sub}>{row.reason}</Text>
            {row.previous ? <Text style={s.sub}>Previously “{row.previous}”</Text> : null}
            {row.status === 'Approved' && row.publication === 'Pending' ? (
              <Text style={s.sub}>Waiting to become available to the agent.</Text>
            ) : null}
            {row.status === 'Approved' && row.publication === 'Failed' ? (
              <Text style={s.error}>Unavailable to the agent. Contact your administrator.</Text>
            ) : null}
            {own && row.status === 'Rejected' ? <Button label="Correct" onPress={() => start(row)} /> : null}
            <View style={s.row}>
              {actions.map((decision) => (
                <Button
                  small
                  key={decision}
                  disabled={busy}
                  label={decision}
                  kind={decision === 'Approve' ? 'tint' : 'secondary'}
                  onPress={() =>
                    void submit({method: 'review', args: {decision, lesson: row.id, base: row.base}})
                  }
                />
              ))}
            </View>
          </View>
        );
      })}
    </>
  );
}
