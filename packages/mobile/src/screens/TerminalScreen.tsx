import {useEffect, useRef, useState, type ComponentRef} from 'react';
import {KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Button} from '../components/Button';
import {useAccess} from '../hooks';
import {TERMINAL_INPUT_MAX, TERMINAL_OPEN_BYTES, type MobileConnection, type MobileTerminal} from '../shared';
import {radius, space, themed, touch, type, useTheme} from '../theme';

type Props = {connection: MobileConnection; chatId: string};
const keys = [['tab','\t'], ['esc','\x1b'], ['up','\x1b[A'], ['down','\x1b[B'], ['left','\x1b[D'], ['right','\x1b[C']] as const;

// Keep the raw tail so escape codes split across packets can be stripped as one.
// Only render plain text. In particular OSC hyperlinks and clipboard commands never reach a native terminal.
function plain(text: string) {
  return text.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\|$)/g, '')
    .replace(/(?:\x1b\[|\x9b)[0-?]*[ -/]*(?:[@-~]|$)/g, '')
    .replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
}

export function TerminalScreen({connection,chatId}: Props) {
  const styles = useStyles();
  const [tabs, setTabs] = useState<MobileTerminal[]>();
  const [selected, select] = useState('');
  const [error, setError] = useState('');
  const [reload, refresh] = useState(0);
  useEffect(() => {
    let live = true;
    setTabs(undefined); setError('');
    void connection.call('terminal.list', {chatId}).then(({terminals})=>{
      if (!live) return;
      select(current=>terminals.some(tab=>tab.id===current) ? current : terminals[0]?.id ?? '');
      setTabs(terminals);
    }, cause=>{
      if (live) setError(cause?.code === 'bad-request' ? 'Update Muster on your computer to view terminals.' : 'Cannot reach terminals on this computer.');
    });
    return () => { live = false; };
  }, [connection,chatId,reload]);
  if (!tabs?.length) return <View style={styles.center}>
    <Text style={styles.note}>{error || (tabs ? 'Open a terminal in this chat on your computer to see it here.' : 'Finding terminals…')}</Text>
    {(error || tabs) ? <Button label="Refresh" onPress={()=>refresh(n=>n+1)}/> : null}
  </View>;
  return <View style={styles.screen}>
    <View style={styles.bar}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
        {tabs.map(tab=><Pressable key={tab.id} accessibilityRole="tab" accessibilityLabel={tab.title} accessibilityState={{selected:tab.id===selected}}
          onPress={()=>select(tab.id)} style={[styles.tab,selected===tab.id && styles.selected]}>
          <Text style={styles.label} numberOfLines={1}>{tab.title}</Text>
        </Pressable>)}
      </ScrollView>
      <Button small kind="plain" label="Refresh" onPress={()=>refresh(n=>n+1)}/>
    </View>
    <Session key={selected} id={selected} chatId={chatId} connection={connection} title={tabs.find(tab=>tab.id===selected)?.title??'Terminal'}/>
  </View>;
}

function Session({connection,chatId,id,title}: Props & {id:string;title:string}) {
  const styles=useStyles(), c=useTheme(), insets=useSafeAreaInsets();
  const access=useAccess(connection);
  const [output,setOutput]=useState('');
  const [running,setRunning]=useState<boolean>();
  const [error,setError]=useState('');
  const [draft,setDraft]=useState('');
  const [ctrl,setCtrl]=useState(false);
  const [skipped,setSkipped]=useState(0);
  const scroll=useRef<ComponentRef<typeof ScrollView>>(null), atEnd=useRef(true);
  const canType=running && access==='act' && !connection.closed;
  useEffect(()=>{
    if (!canType) { setCtrl(false); setDraft(''); }
  },[canType]);
  useEffect(()=>{
    let live=true, opened=false, exited=false, tail='';
    setOutput(''); setRunning(undefined); setSkipped(0); setError('');
    const off=connection.on(event=>{
      if (event.type!=='terminal' || event.id!==id) return;
      if (event.skipped) setSkipped(n=>n+event.skipped!);
      tail=(tail+event.data).slice(-TERMINAL_OPEN_BYTES);
      if (opened) setOutput(plain(tail));
      if (event.exited) { exited=true; setRunning(false); }
    });
    void connection.call('terminal.open',{chatId,id}).then(snapshot=>{
      if (!live) return;
      opened=true;
      tail=(snapshot.text+tail).slice(-TERMINAL_OPEN_BYTES);
      setOutput(plain(tail));
      setRunning(snapshot.running && !exited);
    },()=>{if (live) setError('Could not open this terminal. Refresh to check its status.');});
    return ()=>{
      live=false; off();
      void connection.call('terminal.close',{}).catch(()=>undefined);
    };
  },[connection,chatId,id]);
  const send=(data:string)=>{
    if (!canType || connection.access!=='act') return;
    setCtrl(false); setError('');
    void connection.call('terminal.input',{chatId,id,data}).catch(()=>{
      setError('Input delivery is uncertain. Check the terminal before sending again.');
    });
  };
  return <KeyboardAvoidingView style={styles.screen} behavior={Platform.OS==='ios'?'padding':undefined} keyboardVerticalOffset={insets.top+44}>
    <View style={styles.sessionHeader}>
      <View style={styles.sessionTitle}><Text style={styles.sessionName} numberOfLines={1}>{title}</Text><Text style={styles.sessionState}>{running===undefined?'Opening…':running?'Running':'Ended'}</Text></View>
      <Pressable accessibilityRole="button" accessibilityLabel="Clear terminal output" disabled={!output} onPress={()=>setOutput('')} style={[styles.clearButton,!output&&{opacity:0.4}]}><Text style={styles.clearGlyph}>⌫</Text></Pressable>
    </View>
    <ScrollView ref={scroll} style={styles.console} contentContainerStyle={styles.lines}
      onScroll={({nativeEvent:e})=>{atEnd.current=e.contentSize.height-e.layoutMeasurement.height-e.contentOffset.y<48;}}
      scrollEventThrottle={100} onContentSizeChange={()=>{if(atEnd.current)scroll.current?.scrollToEnd({animated:false});}}>
      <Text selectable style={styles.output}>{output}</Text>
    </ScrollView>
    <View style={[styles.controls,{paddingBottom:Math.max(insets.bottom,space.m)}]}>
      {skipped>0 && <Text style={styles.note}>{skipped.toLocaleString()} characters skipped</Text>}
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {canType ? <>
        <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false} contentContainerStyle={styles.keys}>
          <Pressable accessibilityRole="button" accessibilityLabel="ctrl" accessibilityState={{selected:ctrl}} style={[styles.key,ctrl && styles.selected]} onPress={()=>setCtrl(!ctrl)}>
            <Text style={styles.label}>ctrl</Text>
          </Pressable>
          {keys.map(([name,data])=><Pressable key={name} accessibilityRole="button" accessibilityLabel={name} style={styles.key} onPress={()=>send(data)}>
            <Text style={styles.label}>{name}</Text>
          </Pressable>)}
        </ScrollView>
        <TextInput accessibilityLabel="Terminal input" placeholder={ctrl?'Type a control key':'Type a command'} placeholderTextColor={c.muted} value={draft}
          style={styles.input} maxLength={TERMINAL_INPUT_MAX-1} autoCapitalize="none" autoCorrect={false} spellCheck={false} submitBehavior="submit"
          onChangeText={value=>{
            if (ctrl && /^[a-z]$/i.test(value)) { send(String.fromCharCode(value.toUpperCase().charCodeAt(0)-64)); return; }
            setDraft(value.replace(/[\x00-\x1f\x7f]/g,''));
          }}
          onSubmitEditing={()=>{send(draft+'\r'); setDraft('');}}/>
      </> : !error && <Text style={styles.note}>{running===undefined?'Opening terminal…':running?'Read only':'Terminal ended'}</Text>}
    </View>
  </KeyboardAvoidingView>;
}

const useStyles=themed(c=>StyleSheet.create({
  screen:{flex:1,backgroundColor:c.background},
  center:{flex:1,justifyContent:'center',alignItems:'center',padding:space.xl,gap:space.l},
  bar:{flexDirection:'row',alignItems:'center',paddingRight:space.s},
  tabs:{gap:space.s,padding:space.s},
  tab:{borderRadius:radius.well,minHeight:touch,maxWidth:220,paddingHorizontal:space.l,justifyContent:'center'},
  label:{...type.subhead,color:c.text,fontWeight:'500'},
  console:{flex:1,backgroundColor:c.code},
  lines:{padding:space.m},
  output:{...type.codeBlock,color:c.text,lineHeight:22},
  sessionHeader:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',paddingHorizontal:space.m,paddingVertical:space.s,backgroundColor:c.surface,borderBottomWidth:StyleSheet.hairlineWidth,borderBottomColor:c.border},
  sessionTitle:{flex:1,minWidth:0},sessionName:{...type.subhead,color:c.text,fontWeight:'600'},sessionState:{...type.caption,color:c.muted,marginTop:2},
  clearButton:{width:touch,height:touch,borderRadius:radius.m,alignItems:'center',justifyContent:'center'},clearGlyph:{fontSize:22,color:c.muted},
  controls:{padding:space.m,gap:space.s,backgroundColor:c.background},
  keys:{gap:space.xs},
  key:{borderRadius:radius.m,minWidth:touch,minHeight:touch,paddingHorizontal:space.s,backgroundColor:c.surface,justifyContent:'center',alignItems:'center'},
  selected:{backgroundColor:c.accentTint2},
  input:{...type.codeBlock,minHeight:touch,color:c.text,backgroundColor:c.surface,borderRadius:radius.m,paddingHorizontal:space.m},
  note:{...type.subhead,color:c.muted,textAlign:'center'},
  error:{...type.subhead,color:c.danger},
}));
