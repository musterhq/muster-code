import {useState} from 'react';
import {ActivityIndicator, Pressable, Text, TextInput, View} from 'react-native';
import {agentAvatarImages} from '../components/agentAvatarImages';
import {Button} from '../components/Button';
import {Portrait} from './Portrait';
import {useStyles} from './ui';
import {useTheme} from '../theme';
import type {Resident, Space, Row} from './session';

export function Avatars({value, choose}: {value: string; choose: (value: string) => void}) {
  const c = useTheme();
  return (
    <View style={{flexDirection: 'row', flexWrap: 'wrap', gap: 4}}>
      {Object.keys(agentAvatarImages).map((key) => (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={'Use ' + key}
          accessibilityState={{selected: key === value}}
          key={key}
          onPress={() => choose(key)}
          style={{padding: 6, borderRadius: 22, backgroundColor: key === value ? c.accentTint : 'transparent'}}
        >
          <Portrait avatar={key} size={34} />
        </Pressable>
      ))}
    </View>
  );
}

export function schedule(item: Resident) {
  return (
    [item.interval ? 'Every ' + item.interval + ' h' : '', item.next ? 'next check ' + item.next : '']
      .filter(Boolean)
      .join(' · ')
      .replace(/^n/, 'N') || 'Scheduled'
  );
}

export type ResidentActions = {
  selectResident: (item: Resident) => void;
  updateResident: (method: 'createResident' | 'changeResident', args: Row) => Promise<boolean>;
};
export function Residents({space, selectResident, updateResident}: ResidentActions & {space: Space}) {
  const s = useStyles(),
    c = useTheme();
  const [form, setForm] = useState(false),
    [name, setName] = useState(''),
    [task, setTask] = useState(''),
    [avatar, setAvatar] = useState('robot'),
    [interval, setInterval] = useState('24');
  const [pending, setPending] = useState(false),
    [error, setError] = useState(false),
    [confirm, setConfirm] = useState('');
  if (!space.resident_limit) return null;
  const canCreate = space.resident_remaining > 0 && space.residents.length < space.resident_limit;
  const valid =
    canCreate && name.trim() && task.trim() && /^[1-9]\d{0,2}$/.test(interval) && Number(interval) <= 168;
  async function run(method: 'createResident' | 'changeResident', args: Row) {
    if (pending) return;
    setPending(true);
    setError(false);
    const ok = await updateResident(method, args);
    setPending(false);
    setConfirm('');
    setError(!ok);
    if (ok) {
      setForm(false);
      setName('');
      setTask('');
      setInterval('24');
      setAvatar('robot');
    }
  }
  return (
    <View style={{gap: 8, marginTop: 14}}>
      <Text style={[s.sub, {paddingLeft: 12}]}>24/7 agents</Text>
      {space.residents.map((item) => (
        <View key={item.id} style={s.card}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.name}
            disabled={pending}
            onPress={() => selectResident(item)}
            style={s.row}
          >
            <Portrait avatar={item.avatar} />
            <View style={{flex: 1}}>
              <Text style={s.heading}>{item.name}</Text>
              <Text style={s.sub}>{item.paused ? 'Paused' : schedule(item)}</Text>
            </View>
          </Pressable>
          <Text numberOfLines={2} style={s.sub}>
            {item.task}
          </Text>
          <View style={s.row}>
            {confirm === item.id ? (
              <>
                <Button small label="Cancel" onPress={() => setConfirm('')} />
                <Button
                  small
                  disabled={pending}
                  kind="danger"
                  label="Confirm delete"
                  onPress={() => void run('changeResident', {agent: item.id, action: 'delete'})}
                />
              </>
            ) : (
              <>
                {[item.paused ? 'Resume' : 'Pause', 'Delete'].map((action) => (
                  <Pressable
                    key={action}
                    accessible
                    accessibilityRole="button"
                    accessibilityLabel={action + ' ' + item.name}
                    disabled={pending}
                    style={{minHeight: 40, justifyContent: 'center', paddingHorizontal: 8}}
                    onPress={() =>
                      action === 'Delete'
                        ? setConfirm(item.id)
                        : void run('changeResident', {agent: item.id, action: action.toLowerCase()})
                    }
                  >
                    <Text style={[s.sub, {color: action === 'Delete' ? c.danger : c.accent}]}>{action}</Text>
                  </Pressable>
                ))}
              </>
            )}
          </View>
        </View>
      ))}
      {canCreate && !form ? (
        <Button small label="Create agent" icon="plus" kind="tint" onPress={() => setForm(true)} />
      ) : null}
      {form && canCreate ? (
        <>
          <TextInput
            style={s.field}
            accessibilityLabel="Agent name"
            value={name}
            onChangeText={setName}
            maxLength={80}
            placeholder="Agent name"
            placeholderTextColor={c.muted}
          />
          <Avatars value={avatar} choose={setAvatar} />
          <TextInput
            style={s.field}
            accessibilityLabel="Scheduled task"
            multiline
            value={task}
            onChangeText={setTask}
            maxLength={1000}
            placeholder="What should it check?"
            placeholderTextColor={c.muted}
          />
          <Text style={s.sub}>Repeat every 1 to 168 hours</Text>
          <TextInput
            style={s.field}
            accessibilityLabel="Interval in hours"
            keyboardType="number-pad"
            maxLength={3}
            value={interval}
            onChangeText={setInterval}
          />
          <Button
            label="Start agent"
            kind="primary"
            disabled={pending || !valid}
            onPress={() => void run('createResident', {name: name.trim(), avatar, task: task.trim(), interval})}
          />
          <Button small label="Cancel" onPress={() => setForm(false)} />
        </>
      ) : null}
      {pending ? <ActivityIndicator /> : null}
      {error ? <Text style={s.error}>Couldn’t update this agent. Refresh to check your access.</Text> : null}
    </View>
  );
}
