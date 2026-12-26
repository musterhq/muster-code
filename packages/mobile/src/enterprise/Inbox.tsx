import {Text, View} from 'react-native';
import {Button} from '../components/Button';
import type {Row, Space} from './session';
import type {Reference} from './Documents';
import {useStyles} from './ui';

export function Inbox({
  space,
  rows,
  busy,
  open,
  mark,
}: {
  space: Space;
  rows: Row[];
  busy: boolean;
  open: (item: Reference) => void;
  mark: (item: string, read: string) => void;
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
            {row.source === 'ToDo'
              ? 'Assignment'
              : row.source === 'Notification Log'
                ? 'Notification'
                : row.source}{' '}
            · {row.creation.slice(0, 16)}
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
