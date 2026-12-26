import {useEffect, useRef, useState} from 'react';
import {AppState, Text, TextInput, View} from 'react-native';
import {Button} from '../components/Button';
import type {EnterpriseSession, Row} from './session';
import {useStyles} from './ui';

export function Mattermost({workspace, session}: {workspace: string; session: EnterpriseSession}) {
  const s = useStyles();
  const [open, setOpen] = useState(false);
  const [channel, setChannel] = useState<Row>();
  const [root, setRoot] = useState('');
  const [feed, setFeed] = useState<{key: string; owner: unknown; rows: Row[]}>({key: '', owner: undefined, rows: []});
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState({key: '', owner: undefined as unknown, text: ''});
  const [account, setAccount] = useState({session, workspace});
  if (account.session !== session || account.workspace !== workspace) {
    setAccount({session, workspace});
    setChannel(undefined);
    setRoot('');
    setDraft('');
    setFeed({key: '', owner: undefined, rows: []});
    setFailure({key: '', owner: undefined, text: ''});
  }
  const key = JSON.stringify([workspace, open, channel?.id || '', root]);
  const rows = feed.key === key && feed.owner === session ? feed.rows : [];
  const error = failure.key === key && failure.owner === session ? failure.text : '';
  const setRows = (next: Row[]) => setFeed({key, owner: session, rows: next});
  const setError = (text: string) => setFailure({key, owner: session, text});
  const go = (next: () => void) => {
    setFeed({key: '', owner: undefined, rows: []});
    setFailure({key: '', owner: undefined, text: ''});
    setDraft('');
    next();
  };
  const postTime = (creation: unknown) => {
    const when = creation === null || creation === undefined || creation === '' ? undefined : new Date(Number(creation));
    return when && Number.isFinite(when.getTime()) ? ' · ' + when.toLocaleString() : '';
  };
  const [refresh, setRefresh] = useState(0);
  const sending = useRef(false);
  const destination = {channel: channel?.id || '', root};

  useEffect(() => {
    let live = true, pending = false;

    if (!open) return;
    async function read() {
      if (pending || sending.current || AppState.currentState === 'background') return;
      pending = true;
      setBusy(true);
      try {
        const data = await session.rows('mattermost_read', workspace, destination);
        if (live) {
          setRows(Array.isArray(data) ? data : []);
          setError('');
        }
      } catch {
        if (live) {
          setRows([]);
          setError('Couldn’t load Mattermost. Check My connections and your channel membership.');
        }
      } finally {
        pending = false;
        if (live) setBusy(false);
      }
    }
    void read();
    const timer = setInterval(read, 30000);
    const subscription = AppState.addEventListener('change', (next) => {
      if (next === 'active') void read();
    });
    return () => {
      live = false;
      clearInterval(timer);
      subscription.remove();
    };
  }, [session, workspace, channel, root, open, refresh]);

  async function send() {
    if (busy || sending.current || !channel || !draft.trim()) return;
    sending.current = true;
    setBusy(true);
    try {
      await session.rows('mattermost_send', workspace, {...destination, body: draft.trim()});
      setDraft('');
      setRefresh((n) => n + 1);
    } catch {
      setRows([]);
      setError('Send unconfirmed. Refresh the conversation before sending again. Your draft is here.');
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  const locked = busy || !!draft;
  return (
    <>
      <View style={s.row}>
        <Button small label="Mattermost" kind={open ? 'tint' : 'secondary'} disabled={locked} onPress={() => go(() => {
          setOpen(!open);
          setChannel(undefined);
          setRoot('');
        })} />
        {open && channel && <Button small disabled={locked} label={root ? 'Back to #' + channel.title : 'All channels'}
          onPress={() => go(() => root ? setRoot('') : setChannel(undefined))} />}
        {open && <Button small disabled={busy} label="Refresh Mattermost" onPress={() => setRefresh((n) => n + 1)} />}
      </View>
      {open && <>
        <Text style={s.heading}>{channel ? '#' + channel.title + (root ? ' · Thread' : ' · Recent messages') : 'Approved channels'}</Text>
        {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : !rows.length && <Text style={s.sub}>{busy ? 'Checking…' : channel ? 'No messages yet' : 'No available channels'}</Text>}
        {rows.map((item) => !channel ? (
          <Button key={item.id} label={'#' + item.title} onPress={() => go(() => setChannel(item))} />
        ) : (
          <View style={s.card} key={item.id}>
            <Text style={s.sub}>@{item.author}{postTime(item.creation)}</Text>
            <Text style={s.body}>{item.body}</Text>
            {!root && <Button small kind="plain" label="Open thread" disabled={locked} onPress={() => go(() => setRoot(item.root))} />}
          </View>
        ))}
        {channel && <>
          <TextInput multiline style={s.field} value={draft} editable={!sending.current} maxLength={4000}
            accessibilityLabel={root ? 'Reply in thread' : 'Message channel'}
            placeholder={root ? 'Reply in thread' : 'Message #' + channel.title}
            onChangeText={setDraft} />
          <View style={s.row}>
            {!!draft && <Button small disabled={busy} label="Discard" onPress={() => setDraft('')} />}
            <Button small kind="tint" label={root ? 'Send reply' : 'Send message'} disabled={busy || !!error || !draft.trim()} onPress={() => void send()} />
          </View>
        </>}
      </>}
    </>
  );
}
