import {foldForLayout,useWindowLayout} from '../folding';
/** Tablets, foldables and landscape (#326 phase 4). Compact widths get the phone layout. Medium widths show the chat list
 *  beside the open chat; expanded widths add an inspector with what needs the person. The sidebar collapses; the chat
 *  column is capped at 760 points. A separating hinge takes priority over the inspector. */
import {useState} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {CHAT_COLUMN_MAX, INSPECTOR_WIDTH, SIDEBAR_WIDTH, widthClass} from '../layout';
import {haptics} from '../haptics';
import {radius, space, themed, touch, type, useTheme} from '../theme';
import {Icon} from '../components/Icon';
import {ChatsHome, type ComputersProps} from './ChatsHome';
import {ChatScreen} from './ChatScreen';
import {NeedsYouScreen} from './NeedsYouScreen';

export function TabletShell(props: ComputersProps & {width: number; onOpen?(chatId: string, computerId: string): void; onNew?(): void; searching?: boolean}) {
  const styles = useStyles(), c = useTheme();
  const {width, computers, selectedId, showAll, onOpen} = props;
  const [open, setOpen] = useState<{chatId: string; computerId: string} | null>(null);
  const [sidebar, setSidebar] = useState(true);
  const size = widthClass(width);
  const fold=foldForLayout(useWindowLayout());
  const book=fold?.orientation==='vertical'&&fold.bounds.left>=248&&width-fold.bounds.right>=280;
  const compact=size==='compact'&&!book;
  if (compact&&!open) return <ChatsHome {...props} onOpen={(chatId, computerId) => onOpen ? onOpen(chatId, computerId) : setOpen({chatId, computerId})} />;
  const shown = (showAll ? computers : computers.filter(view => view.id === (selectedId ?? computers[0]?.id))).filter(view => view.connection);
  const current = open ? computers.find(view => view.id === open.computerId) : undefined;
  const toggle = () => { haptics.select(); if(compact)setOpen(null);else setSidebar(on => !on); };
  const sideWidth = book ? fold.bounds.left-space.s*2 : Math.min(SIDEBAR_WIDTH, Math.max(248, Math.floor(width * 0.30)));
  const inspectorWidth = Math.min(INSPECTOR_WIDTH, Math.max(260, Math.floor(width * 0.28)));
  return (
    <View style={styles.row}>
      {!compact&&(sidebar||book) ? <View style={[styles.sidebar, {width: sideWidth,marginRight:book?fold.bounds.right-fold.bounds.left+space.s*2:0}]} testID="tablet-sidebar"><ChatsHome {...props} onOpen={(chatId, computerId) => setOpen({chatId, computerId})} /></View> : null}
      <View key="conversation" style={styles.center}>
        {!book?<View style={styles.toolbar}>
          <Pressable accessibilityRole="button" accessibilityLabel={compact?'Back to chats':sidebar ? 'Hide sidebar' : 'Show sidebar'} onPress={toggle} hitSlop={8} style={styles.tool}><Icon name="sidebar" size={22} color={c.text} stroke={1.9} /></Pressable>
        </View>:null}
        <View style={styles.column} testID="chat-column">
          {open && current?.connection ? <ChatScreen key={`${open.computerId}:${open.chatId}`} connection={current.connection} chatId={open.chatId} path={current.path} />
            : <Text style={styles.empty}>Choose a chat.</Text>}
        </View>
      </View>
      {size === 'expanded' && !book ? <View style={[styles.inspector, {width: inspectorWidth}]} testID="inspector">
        <NeedsYouScreen sources={shown.map(view => ({id: view.id, name: view.name, connection: view.connection!}))} onOpen={(chatId, computerId) => setOpen({chatId, computerId})} />
      </View> : null}
    </View>
  );
}
const useStyles = themed(c => StyleSheet.create({
  row: {flex: 1, flexDirection: 'row', backgroundColor: c.background},
  sidebar: {margin: space.s, marginRight: 0, borderRadius: radius.card, overflow: 'hidden', backgroundColor: c.surface, minWidth: 0},
  center: {flex: 1, minWidth: 0},
  toolbar: {flexDirection: 'row', paddingHorizontal: space.s, minHeight: touch, alignItems: 'center'},
  tool: {width: touch, height: touch, alignItems: 'center', justifyContent: 'center'},
  column: {flex: 1, width: '100%', maxWidth: CHAT_COLUMN_MAX, alignSelf: 'center', minWidth: 0},
  empty: {color: c.muted, ...type.body, textAlign: 'center', marginTop: space.xl},
  inspector: {margin: space.s, marginLeft: 0, borderRadius: radius.card, overflow: 'hidden', backgroundColor: c.surface, minWidth: 0},
}));
