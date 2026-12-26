import {MusterMark} from '../components/MusterMark';
/** Pair this phone with a computer: scan the QR from Settings › Phone, paste its link, or open a muster://pair
 *  link. One attempt at a time: while one is in flight (the desktop may already be waiting on its check code) the scanner is
 *  hidden and Pair does nothing, so a second attempt can't fail with "code already used" over the code the person needs. */
import {useEffect, useRef, useState, type ReactNode} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {groupCheckCode, MobileError, NOT_A_PAIRING_LINK, parsePairingLink, type PairedRecord, type PairingLink} from '../shared';
import type {PairingStore} from '../connection/store';
import {Button} from '../components/Button';
import {errorText} from '../hooks';
import {font, radius, space, themed, type, useTheme} from '../theme';
import {Icon} from '../components/Icon';
import {KeyboardFit} from '../components/KeyboardFit';
import {PairedMoment} from './Moments';
import {InviteJoin} from './InviteJoin';
import {forgetHostedWorkspace, hostedInvite, hostedWorkspaceOrigin, loadHostedWorkspace, saveHostedWorkspace} from '../hosted-workspace';

export interface PairScreenProps {
  /** Runs the pairing handshake; `confirmed` settles when the desktop adds the phone after the owner compared check codes. */
  pairWith(link: PairingLink): Promise<{record: PairedRecord; checkCode: string; confirmed: Promise<void>}>;
  store: PairingStore;
  onPaired?(record: PairedRecord): void;
  /** Continue on the paired moment. */
  onDone?(): void;
  /** The camera scanner (not rendered in tests); it calls back with the scanned text. */
  scanner?: (onScan: (text: string) => void) => ReactNode;
  /** A link the app was opened with (muster://pair?…): filled in and paired at once. */
  initialLink?: string;
  onOrganisation?(): void;
  onSignIn?(): void;
  /** The person joined a team workspace from an invitation and is signed in. */
  onJoined?(): void;
}

export function PairScreen({pairWith, store, onPaired, onDone, scanner, initialLink, onOrganisation, onSignIn, onJoined}: PairScreenProps) {
  const styles = useStyles(), colors = useTheme();
  const [text, setText] = useState(initialLink ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [paired, setPaired] = useState<string | null>(null);
  const [checkCode, setCheckCode] = useState<string | null>(null);
  const [path, setPath] = useState<'team' | 'computer'>('computer');
  const [hosted, setHosted] = useState('');
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [hostedError, setHostedError] = useState<string | null>(null);
  const [savedHosted, setSavedHosted] = useState<string | null>(null);
  useEffect(() => { let alive = true; void loadHostedWorkspace().then(origin => { if (alive && origin) { setSavedHosted(origin); setHosted(origin); } }); return () => { alive = false; }; }, []);
  // State updates land after a render; a ref closes the gap between a scan and a press on the same frame.
  const inFlight = useRef(false);
  const pair = async (value: string) => {
    if (inFlight.current) return;
    let link: PairingLink;
    try { link = parsePairingLink(value); } catch (failure) { setError(failure instanceof MobileError ? failure.message : NOT_A_PAIRING_LINK); return; }
    inFlight.current = true;
    setError(null); setBusy(true);
    try {
      if(initialLink===value){
        const saved=await store.confirmedLink?.(link);
        if(saved){onPaired?.(saved);onDone?.();return;}
      }
      const {record, checkCode: code, confirmed} = await pairWith(link);
      // Nothing is stored until the owner confirms the same code on the computer.
      setCheckCode(code);
      try { await confirmed; } finally { setCheckCode(null); }
      await store.save(record);
      await store.rememberLink?.(link).catch(()=>{});
      setPaired(record.desktopName);
      onPaired?.(record);
    } catch (failure) { setError(errorText(failure)); } finally { inFlight.current = false; setBusy(false); }
  };
  const acceptInvitation = () => {
    const found = hostedInvite(hosted);
    if (!found) { setHostedError('Paste the invitation link from your team, or the https:// address of your workspace.'); return; }
    setHostedError(null);
    if (found.invite) { setInviteLink(hosted.trim()); return; }
    // A bare address has no invitation to accept: remember it and go to sign-in.
    void saveHostedWorkspace(found.origin).then(() => { setSavedHosted(found.origin); onSignIn?.(); }, () => setHostedError('Unable to save this address.'));
  };
  useEffect(() => { if (initialLink) void pair(initialLink); }, [initialLink]);
  if (paired) return <View style={styles.screen}><PairedMoment name={paired} onContinue={() => onDone?.()} /></View>;
  return (
    <KeyboardFit style={styles.screen}><ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <MusterMark size={40}/><Text style={styles.title} accessibilityRole="header">{path === 'team' ? 'Join your team' : 'Pair with your computer'}</Text>
      {!busy && !checkCode ? <View style={styles.tabs} accessibilityRole="tablist">
        {([['team', 'Team workspace'], ['computer', 'My computer']] as const).map(([key, label]) => <Pressable key={key} accessibilityRole="tab" accessibilityLabel={label} accessibilityState={{selected: path === key}} onPress={() => { setPath(key); setError(null); setHostedError(null); }} style={[styles.tab, path === key && styles.tabOn]}><Text style={[styles.tabText, path === key && styles.tabTextOn]}>{label}</Text></Pressable>)}
      </View> : null}
      {checkCode ? <View style={styles.check} accessibilityLabel="Check code">
        <Text style={styles.checkTitle}>Check code</Text>
        <View style={styles.boxes} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">{groupCheckCode(checkCode).split('').map((digit, index) => digit === ' ' ? <View key={index} style={styles.gap} /> : <View key={index} style={styles.box}><Text style={styles.digit}>{digit}</Text></View>)}</View>
        <Text style={styles.hidden}>{groupCheckCode(checkCode)}</Text>
        <Text style={styles.muted}>Make sure your computer shows the same code, then confirm it on your computer with Add phone. If the codes differ, reject it there.</Text>
      </View> : null}
      {path === 'computer' || busy ? <>
      <View style={styles.card}>
        <Icon name="qr" size={26} color={colors.accent} stroke={1.8} />
        <Text style={styles.cardText}>On your computer, open Muster › Settings › General and turn on Mobile companion. Open Phone and choose Pair a phone. Scan the code or paste your one-time link here.</Text>
      </View>
      {scanner && !busy ? <View style={styles.scanner}>{scanner(value => { if (inFlight.current) return; setText(value); void pair(value); })}</View> : null}
      <TextInput style={styles.input} placeholder="Pairing link" placeholderTextColor={colors.muted} value={text} secureTextEntry={busy||!!initialLink} onChangeText={setText} editable={!busy} autoCapitalize="none" autoCorrect={false} />
      <Button label={busy ? 'Pairing…' : 'Pair'} kind="primary" disabled={busy} onPress={() => void pair(text)} />
      </> : null}
      {path === 'team' && !busy && inviteLink ? <InviteJoin link={inviteLink} onCancel={() => setInviteLink(null)} onJoined={() => { setInviteLink(null); setHosted(''); onJoined?.(); }} /> : null}
      {path === 'team' && !busy && !inviteLink ? <View style={styles.hosted}>
        <Icon name="cloud" size={26} color={colors.accent} stroke={1.8} />
        <Text style={styles.cardText}>Your team gave you an invitation to a shared workspace. Paste the link, or the address of your workspace, to join and sign in. Nothing here connects to a computer.</Text>
        <TextInput accessibilityLabel="Invitation link or server address" style={styles.input} placeholder="https://your-team.example.com/invite/…" placeholderTextColor={colors.muted} value={hosted} onChangeText={value => { setHosted(value); setHostedError(null); }} autoCapitalize="none" autoCorrect={false} keyboardType="url" />
        <Button label="Accept invitation" kind="primary" disabled={!hostedInvite(hosted)} onPress={acceptInvitation} />
        <View style={styles.hostedActions}><Pressable accessibilityRole="button" accessibilityLabel="Sign in to server" onPress={async () => {
          if (hosted.trim()) {
            const origin = hostedWorkspaceOrigin(hosted) ?? hostedInvite(hosted)?.origin;
            if (!origin) { setHostedError('Enter the https:// address of your workspace.'); return; }
            try { await saveHostedWorkspace(origin); } catch { setHostedError('Unable to save this address.'); return; }
          }
          onSignIn?.();
        }} style={styles.hostedButton}><Icon name="lock" size={18} color={colors.accent} stroke={1.8} /><Text style={styles.action}>I already have an account</Text></Pressable></View>
        {savedHosted ? <Pressable accessibilityRole="button" accessibilityLabel="Forget saved address" onPress={async () => { await forgetHostedWorkspace(); setSavedHosted(null); setHosted(''); }} style={styles.hostedButton}><Icon name="trash" size={18} color={colors.danger} stroke={1.8} /><Text style={styles.forget}>Forget saved address</Text></Pressable> : null}
        {hostedError ? <Text style={styles.error}>{hostedError}</Text> : null}
      </View> : null}
      {onOrganisation && !busy && !inviteLink ? <Button label="Sign in to your organisation" kind="plain" onPress={onOrganisation} /> : null}
      {error && !checkCode ? <Text style={styles.error}>{error}</Text> : null}
      {path === 'computer' || busy ? <Text style={styles.muted}>A new phone can read your chats. To send, steer or answer from it, choose Can act for it on your computer.</Text> : null}
    </ScrollView></KeyboardFit>
  );
}
const useStyles = themed(colors => StyleSheet.create({
  screen: {flex: 1, backgroundColor: colors.background},
  content: {padding: space.margin, gap: space.l, paddingBottom: 48},
  title: {color: colors.text, ...type.title1},
  card: {flexDirection: 'row', gap: 14, alignItems: 'flex-start', backgroundColor: colors.surface, borderRadius: radius.card, padding: space.l},
  cardText: {flex: 1, color: colors.text, ...type.subhead},
  muted: {color: colors.muted, ...type.footnote},
  scanner: {height: 280, borderRadius: radius.card, overflow: 'hidden', backgroundColor: colors.surface},
  input: {borderWidth: 1, borderColor: colors.control, borderRadius: radius.well, color: colors.text, paddingHorizontal: space.l, height: 50, ...type.body},
  check: {backgroundColor: colors.surface, borderRadius: radius.card, padding: space.l, gap: space.m, alignItems: 'center'},
  checkTitle: {color: colors.text, ...type.headline},
  boxes: {flexDirection: 'row', gap: 6},
  box: {width: 40, height: 52, borderRadius: 12, backgroundColor: colors.fill, alignItems: 'center', justifyContent: 'center'},
  gap: {width: 10},
  digit: {color: colors.text, fontSize: 28, lineHeight: 34, fontWeight: '700', fontFamily: font.mono},
  hidden: {position: 'absolute', opacity: 0, height: 1},
  error: {color: colors.danger, ...type.subhead},
  tabs: {flexDirection: 'row', backgroundColor: colors.surface, borderRadius: radius.capsule, padding: 4},
  tab: {flex: 1, minHeight: 44, borderRadius: radius.capsule, alignItems: 'center', justifyContent: 'center', paddingHorizontal: space.s},
  tabOn: {backgroundColor: colors.fill},
  tabText: {color: colors.muted, ...type.subhead, fontWeight: '600'},
  tabTextOn: {color: colors.text},
  hosted: {backgroundColor: colors.surface, borderRadius: radius.card, padding: space.l, gap: space.s},
  hostedTitle: {color: colors.text, ...type.title3},
  hostedButton: {flexDirection: 'row', alignItems: 'center', gap: space.s, minHeight: 44},
  hostedActions: {flexDirection: 'row', flexWrap: 'wrap', gap: space.l},
  action: {color: colors.accent, ...type.body, fontWeight: '600'},
  forget: {color: colors.danger, ...type.body, fontWeight: '600'},
}));
