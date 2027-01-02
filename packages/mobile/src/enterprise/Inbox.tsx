import {useEffect, useState} from 'react';
import {Text, View, AppState} from 'react-native';
import {Button} from '../components/Button';
import type {EnterpriseSession, Row, Space} from './session';
import type {Reference} from './Documents';
import {useStyles} from './ui';
import {Mattermost} from './Mattermost';

function Notices({
  space,
  rows,
  busy,
  open,
  mark,
  go,
}: {
  space: Space;
  rows: Row[];
  busy: boolean;
  open: (item: Reference) => void;
  mark: (item: string, read: string) => void;
  /** Opens the private agent chat a reply came from. Absent when the workspace has no agent chat. */
  go?: (conversation: string, title: string) => void;
}) {
  const s = useStyles();
  const unread = rows.filter((row) => row.read === '0').length;
  if (!rows.length) return busy ? null : <Text style={s.sub}>No updates in this workspace.</Text>;
  return (
    <>
      <Text style={s.heading}>{unread ? unread + ' unread' : 'You’re caught up'}</Text>
      {rows.map((row) => (
        <View key={row.id} style={s.card}>
          <Text style={s.sub}>
            {row.origin ||
              (row.source === 'ToDo'
                ? 'Assignment'
                : row.source === 'Notification Log'
                  ? 'Notification'
                  : row.source)}
            {row.sender ? ' · From ' + row.sender : ''} · {row.creation.slice(0, 16)}
          </Text>
          <Text style={row.read === '1' ? s.body : s.heading}>{row.title}</Text>
          {row.detail ? <Text style={s.sub}>{row.detail}</Text> : null}
          <View style={s.row}>
            {row.record_id && space.records && space.record_types.includes(row.record_type) ? (
              <Button
                small
                label="Open record"
                kind="tint"
                onPress={() => open({doctype: row.record_type, id: row.record_id, title: row.title})}
              />
            ) : null}
            {row.conversation && go && space.agent ? (
              <Button
                small
                label="Open chat"
                kind="tint"
                disabled={busy}
                onPress={() => go(row.conversation, row.title)}
              />
            ) : null}
            <Button
              small
              label={row.read === '1' ? 'Mark unread' : 'Mark read'}
              disabled={busy}
              kind="plain"
              onPress={() => mark(row.id, row.read === '1' ? '0' : '1')}
            />
          </View>
        </View>
      ))}
    </>
  );
}

const channels = {
  whatsapp: ['WhatsApp', '*'],
  gmail: ['Gmail', 'in:inbox'],
  autodesk: ['AutoCAD', '.dwg'],
} as const;
type Source = keyof typeof channels;
export function Inbox({session, ...props}: Parameters<typeof Notices>[0] & {session: EnterpriseSession}) {
  const s = useStyles();
  const {space} = props;
  const [selected, select] = useState<Source>();
  const [updates, setUpdates] = useState<Row[]>();
  const [error, failed] = useState(false);
  const choices = (Object.keys(channels) as Source[]).filter((key) => space[key]);
  useEffect(() => {
    setUpdates(undefined);
    failed(false);
    if (!selected || !space[selected]) return;
    const channel = selected;
    let active = true,
      pending = false;
    async function check() {
      if (pending || AppState.currentState === 'background') return;
      pending = true;
      try {
        const data = await session.search(space.id, channel, channels[channel][1]);
        if (active) {
          setUpdates(data);
          failed(false);
        }
      } catch {
        if (active) {
          setUpdates(undefined);
          failed(true);
        }
      } finally {
        pending = false;
      }
    }
    void check();
    const timer = setInterval(check, 30000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [space.id, selected, session]);
  return (
    <>
      {space.mattermost && <Mattermost key={space.id} session={session} workspace={space.id} />}
      {choices.length > 0 && (
        <View style={[s.row, {flexWrap: 'wrap'}]}>
          {choices.map((k) => (
            <Button
              key={k}
              small
              label={channels[k][0]}
              kind={k === selected ? 'tint' : 'secondary'}
              onPress={() => {
                setUpdates(undefined);
                select(k === selected ? undefined : k);
              }}
            />
          ))}
        </View>
      )}
      {!!selected && (
        <Text style={s.sub}>
          {error
            ? 'Check My connections.'
            : !updates
              ? 'Checking for updates…'
              : updates.length
                ? 'Recent results · Read only'
                : 'No matching updates'}
        </Text>
      )}
      {updates?.map((r, i) => (
        <View key={i} style={{gap: 4}}>
          <Text style={s.heading}>{r.title}</Text>
          <Text style={s.sub}>{r.detail}</Text>
        </View>
      ))}
      <Notices {...props} />
    </>
  );
}
