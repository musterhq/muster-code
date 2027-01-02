import {Header, Menus, Composer, Introduction, type Menu} from './ChatShell';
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
import {ActivityIndicator, AppState, RefreshControl, ScrollView, Text, TextInput, View} from 'react-native';
import * as SecureStore from 'expo-secure-store';

import {randomUUID} from 'expo-crypto';
import {Button} from '../components/Button';
import {useTheme} from '../theme';
import {ProjectBoard} from './ProjectBoard';
import {Choice, Compact, LargeText, useStyles} from './ui';
import {tabs, type Budget, type EnterpriseSession, type Home, type Row, type Space, type Tab} from './session';

type Target = {
  id: string;
  resident?: string;
  tab?: Tab;
  order?: string;
  conversation?: string;
  title?: string;
  avatar?: string;
};
function fresh(w?: Space): Target | undefined {
  if (!w) return undefined;
  return w.agent ? {id: w.id, tab: 'Agent', conversation: randomUUID()} : {id: w.id};
}
type Write = {method: 'project' | 'project_priority' | 'mark' | 'post' | 'propose' | 'review'; args: Row};
type Props = {initial: Home; session: EnterpriseSession; signOut: () => void};

export function Workspace({initial, session, signOut}: Props) {
  const s = useStyles(),
    colors = useTheme();
  const [menu, show] = useState<Menu>(),
    [compact, setCompact] = useState(false),
    [largeText, setLargeText] = useState(false);
  const preferenceChanged = useRef(false);
  useEffect(() => {
    let active = true;
    void SecureStore.getItemAsync(initial.preferencesKey)
      .then((value) => {
        if (active && !preferenceChanged.current) setCompact(value === '1');
      })
      .catch(() => {});
    void SecureStore.getItemAsync(initial.preferencesKey + '.text')
      .then((value) => {
        if (active && !preferenceChanged.current) setLargeText(value === '1');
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
  function toggleText() {
    preferenceChanged.current = true;
    setLargeText(!largeText);
    void SecureStore.setItemAsync(initial.preferencesKey + '.text', largeText ? '0' : '1').catch(() => {});
  }
  const [preview, setPreview] = useState<Reference>();
  const [chatRecord, setChatRecord] = useState<{space: string; item: Reference}>();
  const [home, setHome] = useState(initial),
    [target, setTarget] = useState<Target | undefined>(() => fresh(initial.workspaces[0]));
  const [rows, setRows] = useState<Row[]>([]),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false);
  const [sendFailure, setSendFailure] = useState(false);
  const [allowance, setAllowance] = useState<{space: string; value: Budget}>();
  const [refreshing, setRefreshing] = useState(false);
  const [seed, setSeed] = useState<string>();
  const [suggested, suggest] = useState<{scope: string; text: string}>();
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
    if (!refresh) setSendFailure(false);
    if (!refresh) {
      show(undefined);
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
      const selected =
        account.workspaces.find((w) => w.id === next?.id) ?? (refresh ? account.workspaces[0] : undefined);
      const permitted = selected ? tabs(selected) : [];
      const switched = selected?.id !== next?.id;
      const resident = selected?.residents.find((a) => a.id === next?.resident);
      if (
        switched ||
        !selected ||
        (next?.resident && !resident) ||
        (next?.tab && !permitted.includes(next.tab) && !(resident && next.tab === 'Agent')) ||
        (!next?.tab && selected.agent)
      ) {
        next = fresh(selected);
        setRows([]);
        setPreview(undefined);
        show(undefined);
      }
      if (next && selected && !selected.agent && !next.resident)
        next = {id: selected.id, tab: next.tab, order: next.order};
      const active = next?.tab,
        order = next?.order;
      if (refresh) {
        setHome(account);
        setPreview((item) => (item && selected && allowedDocument(selected, item) ? item : undefined));
        setTarget(next);
      }
      if (!selected || !active) return true;
      const agent = active === 'Agent' && next?.conversation ? {conversation: next.conversation} : undefined;
      if (active === 'Agent' && !agent && !next?.resident) throw Error();
      if (active === 'Agent' && !write && !next?.title) {
        setRows([]);
        return true;
      }
      let snapshot: Budget | undefined;
      const readChat = async (method: 'messages' | 'post', args: Row) => {
        const reply = await session.chat(method, selected.id, args);
        snapshot = reply.budget;
        return reply.rows;
      };
      const changes: Row = {
        ...write?.args,
        ...agent,
        ...(agent && !next?.title && next?.avatar ? {avatar: next.avatar} : {}),
      };
      const result =
        active === 'Agent' && next?.resident
          ? await session.rows(
              write ? 'residentSend' : 'residentTurns',
              selected.id,
              write
                ? {agent: next.resident, body: write.args.body, request_id: write.args.request_id}
                : {agent: next.resident},
            )
          : write
            ? write.method === 'post'
              ? await readChat('post', changes)
              : await session.rows(write.method, selected.id, changes)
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
                      : active === 'Projects'
                        ? await session.rows('project', selected.id)
                      : active === 'Memory'
                        ? await session.rows('lessons', selected.id)
                        : await readChat('messages', {visibility: active, ...agent});
      if (current !== version.current) return false;
      setRows(result);
      if (active === 'Agent') setAllowance(snapshot ? {space: selected.id, value: snapshot} : undefined);
      if (active === 'Agent' && write?.method === 'post') {
        setPreview(reference(selected, result.at(-1)));
        if (next && !next.title) setTarget({...next, title: write.args.body.slice(0, 90)});
      }
      return true;
    } catch {
      if (write?.method === 'post' && next?.tab === 'Agent' && !next.resident && current === version.current) {
        try {
          const fresh = await session.home();
          const latest = fresh.workspaces.find((w) => w.id === next?.id);
          if (
            current === version.current &&
            fresh.user === home.user &&
            fresh.preferencesKey === home.preferencesKey &&
            latest?.agent &&
            JSON.stringify(latest) === JSON.stringify(space)
          ) {
            setHome(fresh);
            setSendFailure(true);
            return false;
          }
        } catch {
          /* Losing access must clear the old view. */
        }
      }
      if (current === version.current) {
        setPreview(undefined);
        show(undefined);
        setAllowance(undefined);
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
    let pending = false,
      activeCheck = true;
    const policyTimer = setInterval(async () => {
      if (!home.version || failed || running.current || pending || AppState.currentState !== 'active') return;
      pending = true;
      try {
        const next = await session.accessVersion();
        if (activeCheck && (next.version !== home.version || next.sync !== (home.sync || ''))) refresh();
      } catch {
        if (activeCheck) refresh();
      } finally {
        pending = false;
      }
    }, 2500);
    const timer = setInterval(() => {
      if (!failed && AppState.currentState === 'active') refresh();
    }, 30000);
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => {
      activeCheck = false;
      clearInterval(policyTimer);
      clearInterval(timer);
      sub.remove();
    };
  }, [target, failed, home.version, home.sync]);
  useEffect(
    () => () => {
      version.current++;
    },
    [],
  );
  const open = (w: Space, t?: Tab, order?: string) => void load({...target, id: w.id, tab: t, order});
  const newChat = () => void load(fresh(space));
  const back = () => {
    if (space) open(space, space.agent || target?.resident ? 'Agent' : undefined);
  };
  const chat = tab === 'Team' || tab === 'Private' || tab === 'Agent' ? tab : undefined;
  const scope = JSON.stringify([home.version, space?.id, target?.conversation]);
  const prompt = chat === 'Agent' && !target?.resident && suggested?.scope === scope ? suggested.text : undefined;
  const person = space?.residents.find((r) => r.id === target?.resident);
  // The same notice as the desktop: a display snapshot only. The site still checks the ledger on send.
  const budget =
    tab === 'Agent' && !target?.resident && space && allowance?.space === space.id ? allowance.value : undefined;
  const usage = budget ? Math.floor((100 * budget.used) / budget.limit) : 0;
  const profile =
    space && person
      ? {...space, agent_name: person.name, agent_avatar: person.avatar, agent_description: person.task}
      : space && target?.avatar
        ? {...space, agent_avatar: target.avatar}
        : space;
  const nav = {home, space, show, menu, tab, newChat, back, title: person?.name || target?.title};
  async function updateResident(method: 'createResident' | 'changeResident', args: Row) {
    if (!space?.resident_limit || running.current) return false;
    if (
      method === 'createResident' &&
      (!space.resident_remaining || space.residents.length >= space.resident_limit)
    )
      return false;
    if (method === 'changeResident' && !space.residents.some((r) => r.id === args.agent)) return false;
    const current = ++version.current;
    running.current = true;
    try {
      const result = await session.home(method, {...args, workspace: space.id});
      if (version.current !== current) return false;
      const next = result.workspaces.find((w) => w.id === space.id);
      setHome(result);
      if (
        !next ||
        (target?.resident && !next.residents.some((r) => r.id === target.resident)) ||
        (!next.agent && !target?.resident)
      ) {
        setTarget(fresh(next || result.workspaces[0]));
        setPreview(undefined);
        setRows([]);
        show(undefined);
      }
      return true;
    } catch {
      return false;
    } finally {
      if (current === version.current) running.current = false;
    }
  }
  return (
    <LargeText.Provider value={largeText}>
    <Compact.Provider value={compact}>
      <View style={{flex: 1, flexDirection: 'row'}}>
        <View style={{flex: 1}}>
          <Header {...nav} />
          {menu ? (
            <Menus
              {...nav}
              updateResident={updateResident}
              selectResident={(item) => {
                if (space && space.residents.some((r) => r.id === item.id))
                  void load({id: space.id, tab: 'Agent', title: item.name, resident: item.id});
              }}
              session={session}
              select={(w) => {
                if (w.id === space?.id) show(undefined);
                else void load(fresh(w));
              }}
              history={(row) => {
                if (space?.agent)
                  void load({
                    id: space.id,
                    tab: 'Agent',
                    conversation: row.id,
                    title: row.title,
                    avatar: row.avatar,
                  });
              }}
              tool={(t) => {
                if (space) open(space, t);
              }}
              current={target?.conversation}
              refresh={refresh}
              compact={compact}
              signOut={signOut}
              toggle={toggle}
              largeText={largeText}
              toggleText={toggleText}
            />
          ) : null}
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
            contentContainerStyle={[s.content, {flexGrow: 1}, compact && {gap: 8}]}
            onContentSizeChange={() => {
              if (chat && rows.length) scroll.current?.scrollToEnd({animated: false});
            }}
            keyboardShouldPersistTaps="handled"
          >
            {failed ? (
              <>
                <Text style={s.title}>Can’t reach your workspace</Text>
                <Text style={s.body}>Check your connection or sign in again to verify access.</Text>
                <Button label="Reconnect" kind="primary" onPress={refresh} />
              </>
            ) : !space ? (
              <View style={{flex: 1, justifyContent: 'center', gap: 10}}>
                <Text style={s.title}>No workspaces assigned</Text>
                <Text style={s.body}>Ask your administrator to assign you, then refresh here.</Text>
                <Button label="Check again" onPress={refresh} />
              </View>
            ) : (
              <>
                {tab === 'Agent' && profile ? (
                  <Introduction
                    key={target?.conversation || target?.resident}
                    space={profile}
                    empty={!rows.length && !busy}
                    use={!target?.resident ? (text) => suggest({scope, text}) : undefined}
                    choose={
                      !busy && target?.conversation && !target.title
                        ? (avatar) => setTarget({...target, avatar})
                        : undefined
                    }
                  />
                ) : null}
                {!tab ? (
                  <View style={{flex: 1, justifyContent: 'center', gap: 8}}>
                    <Text style={s.brand}>Chat is unavailable</Text>
                    <Text style={s.sub}>
                      {tabs(space).length
                        ? 'Open the tools your organisation has shared with you.'
                        : 'Ask your administrator about access.'}
                    </Text>
                  </View>
                ) : null}
                {busy ? (
                  <View style={s.row}>
                    <ActivityIndicator />
                    {writing.current && tab === 'Agent' ? (
                      <Text accessibilityLiveRegion="polite" style={s.sub}>
                        Working…
                      </Text>
                    ) : null}
                  </View>
                ) : null}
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
                    key={JSON.stringify([space.id, home.version])}
                    session={session}
                    space={space}
                    rows={rows}
                    busy={busy}
                    open={setPreview}
                    mark={(item, read) => void load(target, {method: 'mark', args: {item, read}})}
                    go={
                      space.agent
                        ? (conversation, title) =>
                            void load({id: space.id, tab: 'Agent', conversation, title: title.slice(0, 90)})
                        : undefined
                    }
                  />
                ) : null}
                {tab === 'Drafts' ? (
                  <Drafts key={space.id} workspace={space.id} rows={rows} session={session} refresh={refresh} />
                ) : null}
                {tab === 'Records' ? (
                  <Records key={space.id} space={space} session={session} open={setPreview} />
                ) : null}
                {tab === 'Connections' ? (
                  <Connections
                    key={JSON.stringify([space.id, home.version])}
                    space={space}
                    session={session}
                    rows={rows}
                    refresh={refresh}
                  />
                ) : null}
                {tab === 'Projects' && rows.length ? (
                  <ProjectBoard key={space.id} rows={rows} busy={busy}
                    team={space.team ? () => open(space, 'Team') : undefined}
                    agent={space.agent ? () => void load(fresh(space)) : undefined}
                    change={(args) => void load(target, {method: 'project_priority', args})}
                    open={(args) => void load(target, {method: 'project', args})}
                    follow={space.team ? (text) => { setSeed(text); open(space, 'Team'); } : undefined} />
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
                {chat && profile ? <Messages tab={chat} space={profile} rows={rows} open={setPreview} /> : null}
              </>
            )}
          </ScrollView>
          {budget && usage >= 80 && space ? (
            <Text accessibilityRole="text" accessibilityLiveRegion="polite" style={[s.sub, {paddingHorizontal: 16}]}>
              {Math.min(100, usage)}% of your daily model budget used in {space.name}.{' '}
              {budget.used >= budget.limit
                ? 'Wait for the daily reset or ask your administrator for more.'
                : (budget.limit - budget.used).toLocaleString() + ' units left. Larger requests may need more.'}
            </Text>
          ) : null}
          {sendFailure && (
            <Text accessibilityRole="alert" style={[s.error, {paddingHorizontal: 16}]}>
              The message wasn’t confirmed. Check the attachment and available budget before retrying.
            </Text>
          )}
          {space && (!tab || chat) ? (
            <Composer
              key={JSON.stringify([space.id, tab, target?.conversation, target?.resident, prompt ?? ''])}
              tab={chat}
              initial={chat === 'Team' ? seed : prompt}
              space={space}
              busy={busy}
              personal={!!target?.resident}
              record={
                chatRecord && chatRecord.space === space.id && allowedDocument(space, chatRecord.item)
                  ? chatRecord.item
                  : undefined
              }
              clearRecord={() => setChatRecord(undefined)}
              tools={() => show('tools')}
              send={(body, extra) => {
                setSeed(undefined);
                suggest(undefined);
                return load(target, {
                  method: 'post',
                  args: {visibility: chat!, body, request_id: randomUUID(), ...extra},
                });
              }}
            />
          ) : null}
        </View>
        {space && preview && allowedDocument(space, preview) ? (
          <DocumentPane
            open={setPreview}
            space={space}
            session={session}
            item={preview}
            close={() => setPreview(undefined)}
            ask={
              space.agent
                ? (item) => {
                    const next = target?.tab === 'Agent' && !target.resident ? target : fresh(space);
                    setChatRecord({space: space.id, item: {id: item.id, title: item.title, doctype: item.doctype}});
                    void load(next);
                  }
                : undefined
            }
          />
        ) : null}
      </View>
    </Compact.Provider>
    </LargeText.Provider>
  );
}

type Panel = {rows: Row[]; busy: boolean; submit: (write: Write) => Promise<boolean>};
function Messages({
  tab,
  rows,
  space,
  open,
}: {
  tab: 'Team' | 'Private' | 'Agent';
  rows: Row[];
  space: Space;
  open: (item: Reference) => void;
}) {
  const s = useStyles(),
    c = useTheme();
  return (
    <>
      {tab !== 'Agent' && !rows.length ? (
        <Text style={s.heading}>{tab === 'Private' ? 'Keep a note for yourself' : 'Start a conversation'}</Text>
      ) : null}
      {rows.map((r, i) => {
        const item = tab === 'Agent' ? reference(space, r) : undefined;
        const own = tab === 'Agent' && !r.author;
        return (
          <View
            key={i}
            style={
              own
                ? {
                    alignSelf: 'flex-end',
                    backgroundColor: c.fill,
                    padding: 14,
                    borderRadius: 20,
                    maxWidth: '90%',
                  }
                : tab === 'Agent'
                  ? {gap: 8, paddingVertical: 10}
                  : s.card
            }
          >
            {!own ? (
              <View style={s.row}>
                {tab === 'Agent' && r.author ? <Portrait avatar={space.agent_avatar} size={26} /> : null}
                <Text style={[s.sub, {flex: 1}]}>
                  {[r.author || r.owner, r.creation.slice(0, 16)].filter(Boolean).join(' · ')}
                </Text>
              </View>
            ) : null}
            <Text selectable style={s.body}>
              {r.body}
            </Text>
            {item ? (
              <Button small kind="tint" label={'Open ' + item.title} icon="file" onPress={() => open(item)} />
            ) : null}
          </View>
        );
      })}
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
