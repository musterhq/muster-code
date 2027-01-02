import {useLayoutEffect, useRef, useState} from 'react';
import {Image, Linking, Pressable, Text, TextInput, View} from 'react-native';
import {openBrowserAsync} from 'expo-web-browser';
import {Button} from '../components/Button';
import {useTheme} from '../theme';
import {services, type EnterpriseSession, type Row, type Service, type Space} from './session';
import {useStyles} from './ui';

type Props = {space: Space; session: EnterpriseSession; rows: Row[]; refresh: () => void};
const names = {
  whatsapp: 'WhatsApp',
  gmail: 'Gmail',
  gchat: 'Google Chat',
  drive: 'Google Drive',
  mattermost: 'Mattermost',
  github: 'GitHub',
  autodesk: 'Autodesk Docs',
};
const scope: Partial<Record<Service, string>> = {
  whatsapp: 'Search the latest 100 messages from assigned project groups. Read only.',
  gchat: 'Lets Event Watch read new messages in Google Chat spaces you belong to. Read only. No search.',
  mattermost: 'Read threads and send messages in approved channels from Inbox.',
  github: 'Search issues and pull requests in your assigned repository. Read only.',
  autodesk: 'Find AutoCAD drawings (.dwg) in your assigned project folder. Read only.',
};
export function Connections({space, session, rows, refresh}: Props) {
  const s = useStyles();
  const [warnings, setWarnings] = useState<Record<string, boolean>>({});
  return (
    <>
      <Text style={s.sub}>
        Only you can see these searches and results. To connect, sign in to the same Frappe account in your
        browser.
      </Text>
      {services.map((service) => {
        const entries=rows.filter(row=>row.service===service);
        return entries.slice(0,service==='gmail'?11:1).map(report=>{
        const account=service==='gmail'?report.account:undefined;
        const status=report.connected;
        if (!space[service] || (status !== 'yes' && status !== 'no')) return null;
        // A status or permission change discards the entire search, including any pending reply.
        return (
          <Panel
            key={JSON.stringify([space.id,service,status,account,report.address,account==='new'?entries.length:0])}
            account={account} address={report.address}
            workspace={space.id}
            session={session}
            service={service}
            connected={status === 'yes'}
            refresh={refresh}
            warning={warnings[account || service]}
            warn={(value) => setWarnings((old) => ({...old, [account || service]: value}))}
          />
        );
        });
      })}
    </>
  );
}

function Panel({
  account, address,
  workspace,
  session,
  service,
  connected,
  refresh,
  warning,
  warn,
}: {
  account?:string; address?:string;
  workspace: string;
  session: EnterpriseSession;
  service: Service;
  connected: boolean;
  refresh: () => void;
  warning?: boolean;
  warn: (value: boolean) => void;
}) {
  const s = useStyles(),
    c = useTheme(),
    name = account==='new'?'Another Gmail account':account && address ? 'Gmail · '+address : names[service],
    provider = service === 'mattermost' ? 'Mattermost' : service === 'github' ? 'GitHub' : service === 'autodesk' ? 'Autodesk' : 'Google';
  const [query, setQuery] = useState(''),
    [results, setResults] = useState<Row[]>(),
    [error, setError] = useState('');
  const [busy, setBusy] = useState<'search' | 'link'>(),
    [waiting, setWaiting] = useState(false);
  const generation = useRef(0);
  useLayoutEffect(
    () => () => {
      generation.current++;
    },
    [],
  );
  function reset(value: string) {
    generation.current++;
    setResults(undefined);
    setError('');
    setQuery(value);
    setBusy(undefined);
  }
  async function change() {
    reset('');
    const request = generation.current;
    setBusy('link');
    setWaiting(false);
    try {
      if (connected) {
        const revoked = await session.disconnect(workspace, service,account);
        if (generation.current !== request) return;
        warn(!revoked);
        refresh();
      } else {
        const url = await session.consent(workspace, service,account);
        if (generation.current !== request) return;
        warn(false);
        setWaiting(true);
        // The callback needs the user's existing Frappe cookies. An embedded iOS browser has its own cookie jar.
        await Linking.openURL(url);
        if (generation.current === request) refresh();
      }
    } catch {
      if (generation.current !== request) return;
      setWaiting(false);
      setError(
        connected
          ? 'Couldn’t confirm disconnection. Refresh to check.'
          : `Couldn’t connect. Try again. If it keeps failing, your administrator may need to finish ${provider} setup in Muster Settings.`,
      );
      if (connected) refresh();
    } finally {
      if (generation.current === request) setBusy(undefined);
    }
  }
  async function search() {
    const request = ++generation.current;
    setBusy('search');
    setError('');
    setResults(undefined);
    try {
      const matches = await session.search(workspace, service, query,account);
      if (generation.current === request) setResults(matches);
    } catch {
      if (generation.current !== request) return;
      setError('Search failed. Check your connection and try again.');
      refresh();
    } finally {
      if (generation.current === request) setBusy(undefined);
    }
  }
  return (
    <View style={s.card}>
      <View style={s.row}>
        <View style={{flex: 1, minWidth: 100}}>
          <Text style={s.heading}>{name}</Text>
          <Text style={s.sub}>{connected ? 'Connected' : 'Not connected'}</Text>
        </View>
        {service !== 'whatsapp' && (
          <Button
            small
            kind={connected ? 'secondary' : 'tint'}
            busy={busy === 'link'}
            label={(connected ? 'Disconnect ' : 'Connect ') + name}
            onPress={() => void change()}
          />
        )}
      </View>
      {scope[service] ? <Text style={s.sub}>{scope[service]}</Text> : null}
      {warning ? (
        <Text accessibilityRole="alert" style={s.error}>
          Muster disconnected {name}. {provider} hasn’t confirmed access was removed. Check your {provider}{' '}
          account and remove Muster there.
        </Text>
      ) : null}
      {waiting ? <Text style={s.sub}>Finish in your browser, then return here and refresh.</Text> : null}
      {connected && service !== 'mattermost' && service !== 'gchat' && busy !== 'link' ? (
        <>
          <TextInput
            style={s.field}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            value={query}
            onChangeText={reset}
            placeholderTextColor={c.muted}
            accessibilityLabel={'Search ' + name}
            placeholder={'Search ' + name}
          />
          <View style={s.row}>
            <Button
              small
              icon="search"
              kind="tint"
              label={'Search in ' + name}
              busy={busy === 'search'}
              disabled={!query.trim()}
              onPress={() => void search()}
            />
            {query ? <Button small kind="plain" label="Clear" onPress={() => reset('')} /> : null}
          </View>
        </>
      ) : null}
      {error ? (
        <Text style={s.error} accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
      {results?.length === 0 ? <Text style={s.sub}>No results. Try a different search.</Text> : null}
      {results?.map((row, index) => (
        <View key={row.url || index}>
          <Pressable
            key={index}
            style={{paddingVertical: 8}}
            disabled={!row.url}
            accessibilityRole={row.url ? 'link' : 'text'}
            accessibilityLabel={row.url ? 'Open ' + row.title : undefined}
            onPress={() => {
              if (row.url) void openBrowserAsync(row.url).catch(() => setError('Couldn’t open this result.'));
            }}
          >
            <Text style={[s.heading, row.url ? {color: c.accent} : null]}>{row.title}</Text>
            <Text style={s.sub}>{row.detail}</Text>
          </Pressable>
          {service === 'autodesk' && row.url ? (
            <DrawingHistory workspace={workspace} url={row.url} session={session} />
          ) : null}
        </View>
      ))}
    </View>
  );
}

function DrawingHistory({
  session,
  workspace,
  url,
}: {
  session: EnterpriseSession;
  workspace: string;
  url: string;
}) {
  const s = useStyles();
  const [versions, setVersions] = useState<Row[]>(),
    [busy, setBusy] = useState(false),
    [error, fail] = useState(false);
  const live = useRef(true);
  useLayoutEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  async function check() {
    setBusy(true);
    fail(false);
    setVersions(undefined);
    try {
      const rows = await session.versions(workspace, url);
      if (live.current) setVersions(rows);
    } catch {
      if (live.current) fail(true);
    } finally {
      if (live.current) setBusy(false);
    }
  }
  return (
    <View style={{gap: 8}}>
      <Button
        small
        busy={busy}
        label={versions ? 'Check for changes' : 'Preview and revisions'}
        onPress={() => void check()}
      />
      {error && <Text style={s.error}>Couldn’t verify this drawing. Refresh the folder and try again.</Text>}
      {versions?.map((row) => (
        <View key={row.version}>
          {!!row.image && (
            <Image
              style={{height: 200, width: '100%'}}
              resizeMode="contain"
              accessibilityLabel={row.title + ' preview'}
              source={{uri: 'data:image/png;base64,' + row.image}}
            />
          )}
          <Text style={s.heading}>
            V{row.version}
            {row.current === 'yes' ? ' · Current' : ''} · {row.title}
          </Text>
          <Text style={s.sub}>{row.updated}</Text>
        </View>
      ))}
    </View>
  );
}
