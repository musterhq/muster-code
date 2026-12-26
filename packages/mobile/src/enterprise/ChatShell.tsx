import {Avatars, Residents, type ResidentActions} from './Residents';
import {useLayoutEffect, useState, useRef} from 'react';
import {
  Alert,
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {KeyboardFit} from '../components/KeyboardFit';
import {MusterMark} from '../components/MusterMark';
import {Icon, type IconName} from '../components/Icon';
import {Button} from '../components/Button';
import {useTheme, type} from '../theme';
import {Portrait} from './Portrait';
import {tabs, type Space, type Tab, type Home, type EnterpriseSession, type Row} from './session';
import {Starters} from './Starters';
import {useStyles} from './ui';

type Tool = Exclude<Tab, 'Agent'>;
type Conversation = 'Agent' | 'Team' | 'Private';
const tools: Record<Tool, [string, IconName]> = {
  Team: ['Team chat', 'chats'],
  Private: ['My notes', 'lock'],
  Orders: ['Purchase orders', 'list'],
  Records: ['Records', 'projects'],
  Inbox: ['Inbox', 'needs'],
  Drafts: ['Drafts', 'file'],
  Projects: ['Projects', 'projects'],
  Memory: ['Memory', 'sparkle'],
  Connections: ['My connections', 'cloud'],
};
const available = (space: Space) => tabs(space).filter((key): key is Tool => key !== 'Agent');
export type Menu = 'history' | 'tools' | 'account' | 'contexts';

export function Control({label, icon, press}: {label: string; icon: IconName; press: () => void}) {
  const c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={press}
      style={({pressed}) => ({
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: pressed ? c.fill : 'transparent',
      })}
    >
      <Icon name={icon} color={c.text} size={22} stroke={1.8} />
    </Pressable>
  );
}

type Navigation = {
  space?: Space;
  menu?: Menu;
  show: (menu?: Menu) => void;
  home: Home;
  tab?: Tab;
  newChat: () => void;
  back: () => void;
  title?: string;
};
export function Header({space, show, home, tab, newChat, back, title}: Navigation) {
  const s = useStyles(),
    c = useTheme();
  const tool = tab && tab !== 'Agent' ? tools[tab] : undefined;
  const switchable = home.workspaces.length > 1;
  return (
    <View style={{flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, minHeight: 54}}>
      {tool ? (
        <Control label="Back to chat" icon="chevL" press={back} />
      ) : space?.agent || space?.resident_limit ? (
        <Control label="Open sidebar" icon="sidebar" press={() => show('history')} />
      ) : null}
      <View style={{flex: 1, minWidth: 0, paddingHorizontal: 6}}>
        <Text style={s.heading} numberOfLines={1} accessibilityRole="header">
          {tool?.[0] || title || 'Muster'}
        </Text>
        {switchable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Switch context"
            hitSlop={8}
            onPress={() => show('contexts')}
            style={{flexDirection: 'row', alignItems: 'center', gap: 5}}
          >
            <Text numberOfLines={1} style={[s.sub, {flexShrink: 1}]}>
              {space?.name}
            </Text>
            <Icon name="chevD" size={14} color={c.muted} />
          </Pressable>
        ) : (
          <Text numberOfLines={1} style={{...type.footnote, color: c.muted}}>
            {space?.name || home.name}
          </Text>
        )}
      </View>
      {space && tab && available(space).length ? (
        <Control label="Chat tools" icon="gear" press={() => show('tools')} />
      ) : null}
      {space?.agent ? <Control label="New chat" icon="compose" press={newChat} /> : null}
      <Control label="More options" icon="more" press={() => show('account')} />
    </View>
  );
}

function Option({
  label,
  icon,
  press,
  hint,
  selected,
  avatar,
}: {
  avatar?: string;
  label: string;
  icon: IconName;
  press: () => void;
  hint?: string;
  selected?: boolean;
}) {
  const c = useTheme(),
    s = useStyles();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{selected}}
      onPress={press}
      style={({pressed}) => ({
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        minHeight: 48,
        borderRadius: 16,
        paddingHorizontal: 14,
        paddingVertical: 8,
        backgroundColor: selected || pressed ? c.fill : 'transparent',
      })}
    >
      {avatar ? <Portrait avatar={avatar} size={30} /> : <Icon name={icon} color={c.muted} size={19} />}
      <View style={{flex: 1}}>
        <Text style={s.body} numberOfLines={2}>
          {label}
        </Text>
        {hint ? (
          <Text style={s.sub} numberOfLines={1}>
            {hint}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
}

function History({
  space,
  session,
  open,
  current,
}: {
  space: Space;
  session: EnterpriseSession;
  open: (r: Row) => void;
  current?: string;
}) {
  const s = useStyles(),
    c = useTheme();
  const [query, setQuery] = useState(''),
    [items, setItems] = useState<Row[]>(),
    [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    let active = true;
    setFailed(false);
    void session.rows('chats', space.id).then(
      (rows) => {
        if (active) setItems(rows);
      },
      () => {
        if (active) {
          setItems(undefined);
          setFailed(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [space, session]);
  const matches = items?.filter((item) => item.title.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <TextInput
        accessibilityLabel="Search chats"
        placeholder="Search chats"
        value={query}
        onChangeText={setQuery}
        style={[s.field, {borderWidth: 0, minHeight: 44}]}
        placeholderTextColor={c.muted}
        autoCapitalize="none"
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      <Text style={[s.sub, {marginTop: 14, paddingLeft: 12}]}>Chats</Text>
      {failed ? (
        <Text style={s.error}>Couldn’t load chats. Reopen the sidebar to try again.</Text>
      ) : !matches ? (
        <ActivityIndicator />
      ) : matches.length ? (
        matches.map((row) => (
          <Option
            key={row.id}
            label={row.title}
            avatar={row.avatar || space.agent_avatar}
            selected={current === row.id}
            icon="chats"
            press={() => open(row)}
          />
        ))
      ) : (
        <Text style={[s.sub, {padding: 12}]}>
          {query.trim() ? 'No matching chats.' : 'Your conversations will appear here.'}
        </Text>
      )}
    </>
  );
}

type Menus = Navigation &
  ResidentActions & {
    session: EnterpriseSession;
    select: (w: Space) => void;
    history: (row: Row) => void;
    tool: (t: Tool) => void;
    refresh: () => void;
    signOut: () => void;
    compact: boolean;
    toggle: () => void;
    largeText: boolean;
    toggleText: () => void;
    current?: string;
  };
export function Menus({
  selectResident,
  updateResident,
  menu,
  show,
  home,
  space,
  session,
  select,
  history,
  tool,
  refresh,
  signOut,
  compact,
  toggle,
  largeText,
  toggleText,
  newChat,
  current,
}: Menus) {
  const s = useStyles(),
    c = useTheme();
  const [prefs, setPrefs] = useState(false);
  if (!menu) return null;
  const close = () => show();
  const drawer = menu === 'history';
  return (
    <Modal transparent visible animationType="fade" onRequestClose={close}>
      <View style={{flex: 1, backgroundColor: c.scrim, justifyContent: 'flex-end'}}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Dismiss menu"
          onPress={close}
          style={{position: 'absolute', inset: 0}}
        />
        <SafeAreaView
          edges={drawer ? ['top', 'bottom', 'left'] : ['bottom', 'left', 'right']}
          style={[
            {backgroundColor: c.background},
            drawer
              ? {flex: 1, width: '86%', maxWidth: 370, borderTopRightRadius: 28, borderBottomRightRadius: 28}
              : {maxHeight: '88%', borderTopLeftRadius: 28, borderTopRightRadius: 28},
          ]}
        >
          <KeyboardFit style={drawer ? {flex: 1} : {flexShrink: 1}}>
            <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding: 16, gap: 5}}>
              <View style={{flexDirection: 'row', alignItems: 'center', gap: 10, marginLeft: 10}}>
                {drawer ? <MusterMark size={24} /> : null}
                <Text style={[s.brand, {flex: 1}]} numberOfLines={1}>
                  {drawer
                    ? 'Muster'
                    : menu === 'tools'
                      ? 'Chat tools'
                      : menu === 'contexts'
                        ? 'Switch context'
                        : home.name}
                </Text>
                <Control label="Close menu" icon="x" press={close} />
              </View>
              {drawer && space?.agent ? (
                <>
                  <Option label="New chat" icon="compose" press={newChat} />
                  <History space={space} session={session} current={current} open={history} />
                </>
              ) : null}
              {drawer && space && space.resident_limit > 0 ? (
                <Residents
                  key={space.id}
                  space={space}
                  selectResident={selectResident}
                  updateResident={updateResident}
                />
              ) : null}
              {menu === 'tools' && space?.agent ? (
                <Option label="New chat" icon="compose" press={newChat} />
              ) : null}
              {menu === 'tools' && space
                ? available(space).map((t) => (
                    <Option key={t} label={tools[t][0]} icon={tools[t][1]} press={() => tool(t)} />
                  ))
                : null}
              {menu === 'contexts' && home.workspaces.length > 1
                ? home.workspaces.map((w) => (
                    <Option
                      key={w.id}
                      icon="folder"
                      label={w.name}
                      selected={space?.id === w.id}
                      hint={w.industry}
                      press={() => select(w)}
                    />
                  ))
                : null}
              {menu === 'account' ? (
                <>
                  <Text style={[s.sub, {paddingHorizontal: 12, paddingBottom: 10}]}>{home.user}</Text>
                  <Option
                    icon="refresh"
                    label="Refresh"
                    press={() => {
                      close();
                      refresh();
                    }}
                  />
                  <Option icon="gear" label="Preferences" press={() => setPrefs(!prefs)} />
                  {prefs ? (
                    <View style={s.card}>
                      <Pressable
                        accessibilityRole="switch"
                        accessibilityLabel="Compact spacing"
                        accessibilityState={{checked: compact}}
                        onPress={toggle}
                        style={s.row}
                      >
                        <Text style={[s.heading, {flex: 1}]}>Compact spacing</Text>
                        <Switch value={compact} pointerEvents="none" accessible={false} />
                      </Pressable>
                      <Pressable
                        accessibilityRole="switch"
                        accessibilityLabel="Larger text"
                        accessibilityState={{checked: largeText}}
                        onPress={toggleText}
                        style={s.row}
                      >
                        <Text style={[s.heading, {flex: 1}]}>Larger text</Text>
                        <Switch value={largeText} pointerEvents="none" accessible={false} />
                      </Pressable>
                      <Text style={s.sub}>
                        Only for {home.user} at {home.name} on this phone. Your organisation manages access in Frappe.
                      </Text>
                    </View>
                  ) : null}
                  <Button label="Sign out" kind="danger" onPress={signOut} />
                </>
              ) : null}
            </ScrollView>
          </KeyboardFit>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const fields = {Team: 'Message the team', Private: 'Write a private note', Agent: 'Ask a question'};
export function Composer({
  tab,
  space,
  busy,
  tools,
  send,
  initial,
  personal,
  record,
  clearRecord,
}: {
  personal?: boolean;
  record?: {id: string; title: string; doctype?: string};
  clearRecord?: () => void;
  tab?: Conversation;
  space: Space;
  busy: boolean;
  tools: () => void;
  send: (value: string, extra: Row) => Promise<boolean>;
  initial?: string;
}) {
  const c = useTheme(),
    [text, setText] = useState(initial ?? '');
  const [panel, setPanel] = useState<'files' | 'access'>();
  const [chosen, choose] = useState(1);
  const [files, setFiles] = useState<Array<{name: string; data: string; size: number}>>([]);
  const [error, setError] = useState('');
  const [picking, pick] = useState(false);
  const labels = ['Read only', 'Ask for approval', 'Auto', 'Full access'];
  const ids = ['read-only', 'workspace', 'auto', 'full'];
  const cap = Math.max(0, ids.indexOf(space.chat_access || 'workspace'));
  const effective = Math.min(chosen, cap);
  const selected = tab === 'Agent' && !personal && record?.doctype && record.doctype !== 'Daily brief' ? record : undefined;
  const canAttach = space.files && tab === 'Agent' && !personal && !selected;
  const generation = useRef(0);
  useLayoutEffect(() => {
    generation.current++;
    if (!canAttach) setFiles([]);
    return () => {
      generation.current++;
    };
  }, [canAttach]);
  async function attach(source: 'photo' | 'camera' | 'file') {
    if (!canAttach || picking) return;
    const current = generation.current;
    setPanel(undefined);
    setError('');
    pick(true);
    try {
      const {pickAttachment} = require('../connection/pickers') as typeof import('../connection/pickers');
      const file = await pickAttachment(source);
      if (!file || generation.current !== current) return;
      if (
        !file.bytes.length ||
        file.name.startsWith('.') ||
        !/\.(txt|md|csv|tsv|png|jpg|jpeg|webp|pdf|docx|xlsx|pptx)$/i.test(file.name) ||
        files.some((f) => f.name === file.name) ||
        files.length >= 5 ||
        file.bytes.length + files.reduce((a, f) => a + f.size, 0) > 5242880
      )
        throw Error();
      const {toBase64} =
        require('../../../agent-app/src/shared/mobile/bytes.ts') as typeof import('../../../agent-app/src/shared/mobile/bytes.ts');
      setFiles([...files, {name: file.name, size: file.bytes.length, data: toBase64(file.bytes)}]);
    } catch {
      if (generation.current === current)
        setError('Choose up to 5 different documents or photos, 5 MB total. Check camera permissions.');
    } finally {
      pick(false);
    }
  }
  if (!tab)
    return available(space).length ? (
      <View style={{padding: 16}}>
        <Button label="Chat tools" icon="plus" onPress={tools} />
      </View>
    ) : null;
  const disabled = busy || picking || (!text.trim() && !files.length && !selected);
  return (
    <View
      style={{
        paddingHorizontal: 16,
        paddingBottom: 14,
        paddingTop: 8,
        gap: 8,
        maxWidth: 780,
        width: '100%',
        alignSelf: 'center',
      }}
    >
      {panel && (
        <Modal visible transparent animationType="fade" onRequestClose={() => setPanel(undefined)}>
          <View style={{flex: 1, justifyContent: 'flex-end', backgroundColor: c.scrim}}>
            <Pressable
              style={{position: 'absolute', inset: 0}}
              accessibilityLabel="Dismiss menu"
              onPress={() => setPanel(undefined)}
            />
            <SafeAreaView
              edges={['bottom', 'left', 'right']}
              style={{
                backgroundColor: c.background,
                borderTopLeftRadius: 24,
                borderTopRightRadius: 24,
                padding: 18,
                gap: 8,
              }}
            >
              <View style={{flexDirection: 'row', alignItems: 'center'}}>
                <Text style={{...type.body, color: c.text, flex: 1, fontWeight: '600'}}>
                  {panel === 'files' ? 'Add files and more' : 'Permissions'}
                </Text>
                <Control label="Close menu" icon="x" press={() => setPanel(undefined)} />
              </View>
              {panel === 'files' ? (
                canAttach ? (
                  <View style={{flexDirection: 'row', gap: 6, flexWrap: 'wrap'}}>
                    <Button icon="image" label="Photo" onPress={() => void attach('photo')} />
                    <Button icon="camera" label="Camera" onPress={() => void attach('camera')} />
                    <Button icon="file" label="File" onPress={() => void attach('file')} />
                  </View>
                ) : (
                  <Text style={{...type.footnote, color: c.muted}}>
                    File uploads are off for this workspace.
                  </Text>
                )
              ) : (
                labels.map((label, i) => (
                  <Button
                    key={label}
                    kind={i === effective ? 'tint' : 'plain'}
                    icon={i === effective ? 'check' : 'shield'}
                    label={label}
                    disabled={i > cap || busy}
                    onPress={() => {
                      const apply = () => {
                        choose(i);
                        setPanel(undefined);
                      };
                      if (i === 3 && effective !== 3)
                        Alert.alert('Full access within company permissions?', 'ERP approvals still apply.', [
                          {text: 'Cancel', style: 'cancel'},
                          {text: 'Continue', onPress: apply},
                        ]);
                      else apply();
                    }}
                  />
                ))
              )}
              <Text style={{...type.footnote, color: c.muted}}>
                {panel === 'files'
                  ? '5 MB total. The model sees a text excerpt.'
                  : 'Your company sets the limit. ERP approvals still apply.'}
              </Text>
            </SafeAreaView>
          </View>
        </Modal>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={{...type.footnote, color: c.danger}}>
          {error}
        </Text>
      )}
      {selected ? (
        <>
          <Button
            icon="x"
            small
            label={'Remove ' + selected.doctype + ' ' + (selected.title || selected.id)}
            disabled={busy}
            onPress={() => clearRecord?.()}
          />
          <Text style={{...type.footnote, color: c.muted}}>
            The site checks your access again before the agent reads this record.
          </Text>
        </>
      ) : null}
      {files.map((f) => (
        <Button
          key={f.name}
          icon="x"
          small
          label={'Remove ' + f.name}
          disabled={busy || picking}
          onPress={() => setFiles(files.filter((x) => x !== f))}
        />
      ))}
      <View
        style={{
          flexDirection: 'row',
          backgroundColor: c.surface,
          padding: 6,
          borderRadius: 26,
          alignItems: 'flex-end',
        }}
      >
        {tab === 'Agent' && !personal && !selected ? (
          <Control label="Add files and more" icon="plus" press={() => setPanel('files')} />
        ) : null}
        <TextInput
          accessibilityLabel={fields[tab]}
          value={text}
          onChangeText={setText}
          editable={!busy}
          placeholder={tab === 'Agent' ? 'Ask anything…' : fields[tab]}
          multiline
          maxLength={4000}
          placeholderTextColor={c.muted}
          style={{
            ...type.body,
            color: c.text,
            flex: 1,
            minHeight: 44,
            maxHeight: 130,
            paddingVertical: 10,
            paddingHorizontal: 10,
          }}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tab === 'Private' ? 'Save note' : 'Send'}
          disabled={disabled}
          onPress={async () => {
            if (
              await send(
                text.trim() || (selected ? 'Explain the selected record.' : 'Explain the attached material.'),
                tab === 'Agent' && !personal
                  ? {
                      access_mode: ids[effective]!,
                      ...(selected
                        ? {record_type: selected.doctype!, record: selected.id}
                        : files.length
                        ? {files: JSON.stringify(files.map(({name, data}) => ({name, data})))}
                        : {}),
                    }
                  : {},
              )
            ) {
              setText('');
              setFiles([]);
              setError('');
              if (selected) clearRecord?.();
            }
          }}
          style={{
            width: 44,
            height: 44,
            borderRadius: 22,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: disabled ? c.fill : c.accentFill,
          }}
        >
          <Icon
            name={tab === 'Private' ? 'check' : 'up'}
            color={disabled ? c.muted : c.onAccent}
            size={20}
            stroke={2.3}
          />
        </Pressable>
      </View>
      <View style={{flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4, gap: 12}}>
        {tab === 'Agent' && !personal && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Access"
            onPress={() => setPanel('access')}
            style={({pressed}) => ({
              minHeight: 40,
              alignItems: 'center',
              flexDirection: 'row',
              gap: 6,
              paddingHorizontal: 10,
              borderRadius: 20,
              backgroundColor: pressed ? c.fill : 'transparent',
            })}
          >
            <Icon name="shield" size={16} color={c.text} />
            <Text style={{...type.footnote, color: c.text}}>{labels[effective]}</Text>
            <Icon name="chevD" size={13} color={c.muted} />
          </Pressable>
        )}
        <Text numberOfLines={1} style={{...type.footnote, flex: 1, color: c.muted, textAlign: 'right'}}>
          {tab === 'Agent'
            ? space.model || 'Private chat'
            : tab === 'Private'
              ? 'Only you can read these notes.'
              : 'Shared with everyone in ' + space.name}
        </Text>
      </View>
    </View>
  );
}

export function Introduction({
  space,
  empty,
  choose,
  use,
}: {
  space: Space;
  empty: boolean;
  choose?: (key: string) => void;
  use?: (prompt: string) => void;
}) {
  const [editing, edit] = useState(false);
  const s = useStyles();
  return (
    <View
      style={
        empty
          ? {flex: 1, alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 14}
          : {...s.row}
      }
    >
      {choose ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Choose chat avatar"
          onPress={() => edit(!editing)}
        >
          <Portrait avatar={space.agent_avatar} size={62} />
        </Pressable>
      ) : (
        <Portrait avatar={space.agent_avatar} size={empty ? 62 : 34} />
      )}
      {editing && choose ? (
        <Avatars
          value={space.agent_avatar}
          choose={(key) => {
            choose(key);
            edit(false);
          }}
        />
      ) : null}
      <View style={empty ? {alignItems: 'center', gap: 8} : {flex: 1}}>
        <Text style={empty ? [s.brand, {textAlign: 'center'}] : s.heading}>
          {empty ? 'What should we work on?' : space.agent_name}
        </Text>
        {empty ? <Text style={s.heading}>{space.agent_name}</Text> : null}
        {space.agent_description ? (
          <Text style={[s.sub, empty && {textAlign: 'center'}]}>{space.agent_description}</Text>
        ) : null}
        {empty && use ? <Starters space={space} use={use} /> : null}
      </View>
    </View>
  );
}
