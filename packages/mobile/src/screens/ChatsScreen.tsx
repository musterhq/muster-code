/** The computer's chats in the v3 layout (MUS-SPEC-23-24B): two-line rows (what the chat is, and what it is doing now) with a
 *  36 pt status glyph, grouped into Active (running or waiting on the person) and Earlier. No filter chips: search lives in the
 *  tab bar. A chat that starts running moves into Active with a selection tick. With several computers shown together each
 *  row names its computer; a computer that can't be reached shows its cached chats under a calm banner, a running chat
 *  reading "Was running" (#326 phase 4). */
import {memo, useEffect, useMemo, useRef, useState, type ReactElement} from 'react';
import {Pressable, RefreshControl, StyleSheet, Text, TextInput, View} from 'react-native';
import {LegendList} from '@legendapp/list/react-native';
import type {MobileChat, MobileConnection} from '../shared';
import {errorText} from '../hooks';
import {haptics} from '../haptics';
import {ago, clock} from '../time';
import {offlineOf} from '../offline/connection';
import {ConnectionBanner} from '../components/ConnectionBanner';
import type {LinkPath} from '../connection/link';
import {Icon} from '../components/Icon';
import {GLYPH_WORD, glyphColor, glyphOf, Shimmer, StatusGlyph} from '../components/v3';
import {TAB_BAR_SPACE} from '../components/GlassTabBar';
import {size, space, themed, type, useTheme} from '../theme';

export {ago};
const ACTIVE = new Set<MobileChat['status']>(['running', 'stopping', 'waiting']);
const isActive = (chat: MobileChat) => ACTIVE.has(chat.status) || chat.needsYou > 0;
/** What a chat is doing now, in plain words (the lead word is coloured for a chat that needs the person or failed). */
function doing(chat: MobileChat, offline: boolean): {lead?: string; text: string} {
  switch (chat.status) {
    case 'running': return {text: offline ? 'Was running' : 'Working'};
    case 'stopping': return {text: 'Stopping'};
    case 'waiting': return {lead: 'Needs you', text: ''};
    case 'failed': return {lead: 'Failed', text: ''};
    case 'interrupted': return {text: 'Stopped'};
    case 'completed': return {text: 'Done'};
    default: return {text: ''};
  }
}

/** One computer's chats, as the screen gets them. `path` is how the phone reaches it (for the banner). */
export interface ChatSource { id: string; name: string; connection: MobileConnection; path?: LinkPath }
interface Row { key: string; chat: MobileChat; computerId: string; computer: string | null; offline: boolean }
type Entry = {header: string; groupKey?: string} | Row;

const ChatRow = memo(function ChatRow({row, onOpen}: {row: Row; onOpen(chatId: string, computerId: string): void}) {
  const styles = useStyles(), c = useTheme();
  const {chat} = row, kind = glyphOf(chat.status, row.offline), what = doing(chat, row.offline);
  const context = [row.computer, chat.place, what.text].filter(Boolean).filter((value,index,all)=>all.findIndex(other=>other?.toLowerCase()===value?.toLowerCase())===index);
  const rest = context.join(' · ');
  const line = what.lead ? [what.lead, rest].filter(Boolean).join(' · ') : rest;
  return (
    <Pressable testID={`chat-row-${chat.id}`} accessibilityRole="button" accessibilityLabel={`${chat.title}, ${GLYPH_WORD[kind]}${line && line !== GLYPH_WORD[kind] ? `, ${line}` : ''}`}
      onPress={() => onOpen(chat.id, row.computerId)} style={({pressed}) => [styles.row, pressed && styles.pressed]}>
      <View style={styles.lead}>{chat.assistant?<View style={{width:36,height:36,borderRadius:18,backgroundColor:c.accentTint,alignItems:'center',justifyContent:'center'}}><Text style={{color:c.accent,fontWeight:'600',fontSize:18}}>{chat.title.slice(0,1)}</Text></View>:<StatusGlyph kind={kind} />}</View>
      <View style={styles.body}>
        <View style={styles.top}>
          <Text style={styles.title} numberOfLines={1}>{chat.title}</Text>
          <Text style={styles.time}>{ago(chat.updatedAt)}</Text>
        </View>
        {kind === 'running' ? <Shimmer text={rest} style={styles.preview} />
          : <Text style={styles.preview} numberOfLines={1}>
            {what.lead ? <Text style={{color: glyphColor(c, kind), fontWeight: '500'}}>{what.lead}</Text> : null}
            {what.lead && rest ? ' · ' : ''}{rest}
          </Text>}
      </View>
    </Pressable>
  );
});

function OfflineRow({name, lastSync, onRetry}: {name:string; lastSync:number|null; onRetry():void}) {
  const s=useStyles(), [expanded,setExpanded]=useState(false);
  const cached=lastSync?`Showing what it sent at ${clock(lastSync)}`:'Showing cached chats';
  return <View style={s.offlineWrap}><Pressable accessibilityRole="button" accessibilityLabel={`${name} offline`} accessibilityState={{expanded}} onPress={()=>setExpanded(value=>!value)} style={s.offlineRow}><Icon name="cloud" size={18} color={useTheme().muted}/><View style={s.offlineBody}><Text style={s.offlineName} numberOfLines={1}>{`${name} offline`}</Text><Text style={s.offlineSub} numberOfLines={1}>{cached}</Text></View><Pressable accessibilityRole="button" accessibilityLabel="Retry" onPress={onRetry} style={s.retry}><Text style={s.retryText}>Retry</Text></Pressable><Icon name={expanded?'chevU':'chevD'} size={15} color={useTheme().muted}/></Pressable>{expanded?<View style={s.offlineDetail}><Text style={s.offlineSub}>Cached chats remain readable while this computer reconnects.</Text></View>:null}</View>;
}

function Header({label}: {label: string}) {
  const styles = useStyles();
  return <View accessible accessibilityRole="header" accessibilityLabel={label} style={styles.header}><Text style={styles.headerText}>{label}</Text></View>;
}

const tags = new WeakMap<MobileConnection, number>();
let lastTag = 0;
/** Changes when a source is added, removed or gets a new connection (a reconnect, or going offline). */
const sourcesKey = (sources: ChatSource[]): string => sources.map(source => { let tag = tags.get(source.connection); if (!tag) tags.set(source.connection, tag = ++lastTag); return `${source.id}#${tag}`; }).join(',');

/** The chats of every source, kept live: a list call per source, then its chats events. */
function useChatsFrom(sources: ChatSource[]) {
  const [lists, setLists] = useState<Record<string, MobileChat[]>>({});
  const [error, setError] = useState<string | null>(null);
  const key = sourcesKey(sources);
  const load = (source: ChatSource) => source.connection.call('chats.list', {}).then(result => { setLists(current => ({...current, [source.id]: result.chats})); setError(null); }, failure => setError(errorText(failure)));
  useEffect(() => {
    setLists({});
    const offs = sources.map(source => {
      void load(source);
      return source.connection.on(event => { if (event.type === 'chats') setLists(current => ({...current, [source.id]: event.chats})); });
    });
    return () => { for (const off of offs) off(); };
  }, [key]);
  const ready = sources.every(source => lists[source.id]);
  return {lists: ready ? lists : null, error, refresh: () => Promise.all(sources.map(load))};
}

/** `header`: the screen's large title, scrolled with the list. `searching`: show the search field (from the tab bar). */
export function ChatsScreen({connection, sources: given, onOpen, header, searching = false, empty, projects = false}: {projects?: boolean; connection?: MobileConnection; sources?: ChatSource[]; onOpen(chatId: string, computerId: string): void; header?: ReactElement; searching?: boolean; empty?: ReactElement}) {
  const styles = useStyles(), c = useTheme();
  const sources = given ?? (connection ? [{id: '', name: connection.desktopName, connection}] : []);
  const {lists, error, refresh} = useChatsFrom(sources);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState('');
  const several = sources.length > 1;
  const rows = useMemo(() => !lists ? null : sources.flatMap(source => (lists[source.id] ?? []).map((chat): Row => ({key: `${source.id}:${chat.id}`, chat, computerId: source.id, computer: several ? source.name : null, offline: Boolean(offlineOf(source.connection))})))
    .sort((a, b) => b.chat.updatedAt.localeCompare(a.chat.updatedAt)), [lists, several, sourcesKey(sources)]);
  // A row moving into Active gives one selection tick (not on the first load).
  const active = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!rows || projects) return;
    const now = new Set(rows.filter(row => isActive(row.chat)).map(row => row.key));
    if (active.current && [...now].some(key => !active.current!.has(key))) haptics.select();
    active.current = now;
  }, [rows, projects]);
  const entries = useMemo((): Entry[] => {
    const needle = searching ? query.trim().toLowerCase() : '';
    const shown = needle ? (rows ?? []).filter(row => row.chat.title.toLowerCase().includes(needle) || (row.chat.place ?? '').toLowerCase().includes(needle)) : rows ?? [];
    if (projects) {
      // Preserve recency within each project. A folder and a project can have the same name.
      const groups = new Map<string, Row[]>();
      for (const row of shown) {
        if (!row.chat.projectId) continue;
        const key = JSON.stringify([row.computerId, row.chat.projectId]);
        const group = groups.get(key);
        if (group) group.push(row);
        else groups.set(key, [row]);
      }
      return Array.from(groups, ([groupKey, group]) => {
        const first = group[0]!;
        const header = [first.chat.place || 'Untitled project', first.computer].filter(Boolean).join(' · ');
        return [{header, groupKey}, ...group];
      }).flat();
    }
    const assistants=shown.filter(row=>row.chat.assistant);
    const now = shown.filter(row => !row.chat.assistant&&isActive(row.chat)), earlier = shown.filter(row => !row.chat.assistant&&!isActive(row.chat));
    return [...(assistants.length?[{header:'Assistants'},...assistants]:[]),...(now.length ? [{header: 'Active'}, ...now] : []), ...(earlier.length ? [{header: 'Earlier'}, ...earlier] : [])];
  }, [rows, query, searching, projects]);
  const pull = () => { setRefreshing(true); void refresh().finally(() => setRefreshing(false)); };
  const top = (
    <View>
      {header}
      {searching ? <View style={styles.search}>
        <Icon name="search" size={18} color={c.muted} />
        <TextInput style={styles.searchInput} placeholder="Search chats" placeholderTextColor={c.muted} value={query} onChangeText={setQuery} autoFocus autoCorrect={false} returnKeyType="search" />
      </View> : null}
      {sources.filter(source=>offlineOf(source.connection)).map(source => { const offline = offlineOf(source.connection)!; return <OfflineRow key={source.id} name={source.name} lastSync={offline.cache.lastSync(offline.computerId)} onRetry={offline.retry} />; })}
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
  return (
    <View style={styles.screen}>
      <LegendList
        testID="chats-list"
        data={entries}
        keyExtractor={entry => 'header' in entry ? `h:${entry.groupKey ?? entry.header}` : entry.key}
        getItemType={entry => 'header' in entry ? 'header' : 'row'}
        estimatedItemSize={size.chatRow}
        recycleItems={false}
        ListHeaderComponent={top}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={pull} tintColor={c.muted} />}
        ListEmptyComponent={rows ? (query ? <Text style={styles.empty}>No chats match “{query}”.</Text> : empty ?? <Text style={styles.empty}>{`No chats on ${several ? 'your computers' : sources[0]?.name ?? 'your computer'} yet.`}</Text>) : <Skeleton />}
        renderItem={({item: entry}) => 'header' in entry ? <Header label={entry.header} /> : <ChatRow row={entry} onOpen={onOpen} />}
      />
    </View>
  );
}

/** Loading: skeletons the shape of the two-line row, so nothing jumps when the list lands. */
function Skeleton() {
  const styles = useStyles();
  return (
    <View accessibilityLabel="Loading chats" testID="chats-loading">
      {Array.from({length: 6}, (_, index) => (
        <View key={index} style={styles.row}>
          <View style={[styles.lead, styles.skeletonDot]} />
          <View style={[styles.body, {gap: 8, paddingTop: 6}]}><View style={[styles.bar, {width: '55%'}]} /><View style={[styles.bar, {width: '75%', height: 10}]} /></View>
        </View>
      ))}
    </View>
  );
}

const useStyles = themed(c => StyleSheet.create({
  screen: {flex: 1, backgroundColor: c.background},
  content: {paddingBottom: TAB_BAR_SPACE},
  header: {paddingHorizontal: space.margin, paddingTop: space.l, paddingBottom: space.s},
  headerText: {color: c.muted, ...type.footnote, fontWeight: '500'},
  row: {flexDirection: 'row', gap: space.m, minHeight: size.chatRow, paddingTop: space.m, paddingBottom: space.m, paddingLeft: space.l, paddingRight: space.margin},
  pressed: {backgroundColor: c.surface},
  lead: {width: size.glyph, height: 44, alignItems: 'center', justifyContent: 'center'},
  body: {flex: 1, minWidth: 0, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border, paddingBottom: space.s},
  top: {flexDirection: 'row', alignItems: 'baseline', gap: space.s},
  title: {flex: 1, color: c.text, ...type.headline},
  time: {color: c.muted, ...type.subhead},
  preview: {color: c.muted, ...type.subhead, marginTop: 3},
  search: {flexDirection: 'row', alignItems: 'center', gap: space.s, marginHorizontal: space.l, marginBottom: space.s, paddingHorizontal: space.m, height: 40, borderRadius: 20, backgroundColor: c.fill},
  searchInput: {flex: 1, color: c.text, ...type.body, paddingVertical: 0},
  empty: {color: c.muted, ...type.callout, padding: space.margin, textAlign: 'center'},
  error: {color: c.danger, ...type.footnote, paddingHorizontal: space.margin},
  offlineWrap:{marginHorizontal:space.card,marginVertical:space.s,borderRadius:18,backgroundColor:c.surface,overflow:'hidden'},
  offlineRow:{minHeight:44,flexDirection:'row',alignItems:'center',gap:space.s,paddingHorizontal:space.m},
  offlineBody:{flex:1,minWidth:0,gap:1},offlineName:{color:c.text,...type.subhead,fontWeight:'600'},offlineHint:{color:c.muted,...type.footnote},
  offlineDetail:{flexDirection:'row',alignItems:'center',gap:space.m,paddingHorizontal:space.m,paddingBottom:space.m},offlineSub:{flex:1,minWidth:0,color:c.muted,...type.footnote},retry:{minHeight:36,justifyContent:'center',paddingHorizontal:space.m,borderRadius:18,backgroundColor:c.accentTint},retryText:{color:c.accent,...type.footnote,fontWeight:'600'},
  skeletonDot: {borderRadius: size.glyph / 2, backgroundColor: c.surface, width: size.glyph, height: size.glyph},
  bar: {height: 13, borderRadius: 6, backgroundColor: c.surface},
}));
