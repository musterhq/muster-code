import {useState} from 'react';
import {Text, View} from 'react-native';
import {Button} from '../components/Button';
import type {Row} from './session';
import {Choice, useStyles} from './ui';

function list(value?: string): string[] {
  try {
    const result: unknown = JSON.parse(value || '');
    if (Array.isArray(result) && result.every((item) => typeof item === 'string')) return result;
  } catch {}
  return [];
}

export function followUp(project: Row, task: Row) {
  return `Follow-up on ${project.id} task ${task.id}: `;
}

export function ProjectBoard({
  rows,
  busy,
  team,
  agent,
  change,
  open,
  follow,
}: {
  rows: Row[];
  busy: boolean;
  open?: (args: Row) => void;
  follow?: (text: string) => void;
  team?: () => void;
  agent?: () => void;
  change: (args: Row) => void;
}) {
  const s = useStyles();
  const [project, ...tasks] = rows;
  const [selected, select] = useState<string | undefined>(project.focus || undefined);
  const start = Number(project.start) || 0;
  const done = tasks.filter((task) => task.status === 'Completed').length;
  return (
    <>
      <View style={s.card}>
        <Text style={s.sub}>{project.id}</Text>
        <Text style={s.heading}>{project.title}</Text>
        <Text style={s.sub}>
          {tasks.length ? `${done} of ${tasks.length} tasks completed` : 'No visible tasks yet.'}
        </Text>
        {team || agent ? (
          <View style={s.row}>
            {team ? <Button small label="Team chat" disabled={busy} onPress={team} /> : null}
            {agent ? <Button small label="New private chat" disabled={busy} onPress={agent} /> : null}
          </View>
        ) : null}
      </View>
      {project.notice ? (
        <Text accessibilityRole="alert" style={s.error}>
          {project.notice}
        </Text>
      ) : null}
      {project.truncated === '1' ? (
        <Text style={s.sub}>Showing the 100 most recently updated tasks and their visible dependencies.</Text>
      ) : null}
      {open && (project.focus || start || project.next) ? (
        <View style={s.row}>
          {project.focus || start ? <Button small label="All tasks" disabled={busy} onPress={() => open({})} /> : null}
          {!project.focus && start >= 100 ? (
            <Button small label="Previous 100" disabled={busy} onPress={() => open({start: String(start - 100)})} />
          ) : null}
          {!project.focus && project.next ? (
            <Button small label="Next 100" disabled={busy} onPress={() => open({start: project.next})} />
          ) : null}
        </View>
      ) : null}
      {tasks.map((task) => {
        const dependencies = list(task.dependencies);
        return selected === task.id ? (
          <View style={s.card} key={task.id}>
            <Text style={s.sub}>{task.id}</Text>
            <Text style={s.heading}>{task.title}</Text>
            <Text style={s.sub}>{[task.status, task.owner, task.due && 'Due ' + task.due].filter(Boolean).join(' · ')}</Text>
            {task.description ? <Text style={s.body}>{task.description}</Text> : null}
            {dependencies.length ? <Text style={s.body}>Depends on {dependencies.join(', ')}</Text> : null}
            {(open && project.focus !== task.id) || follow ? (
              <View style={s.row}>
                {open && project.focus !== task.id ? (
                  <Button small label="Open task" disabled={busy} onPress={() => open({task: task.id})} />
                ) : null}
                {follow ? (
                  <Button small label="Follow up in team chat" disabled={busy} onPress={() => follow(followUp(project, task))} />
                ) : null}
              </View>
            ) : null}
            {task.editable === '1' ? (
              <View style={s.row}>
                <Text style={s.sub}>Priority</Text>
                {list(task.priorities).map((priority) => (
                  <Button
                    small
                    key={priority}
                    label={priority}
                    kind={priority === task.priority ? 'tint' : 'secondary'}
                    disabled={busy || priority === task.priority}
                    onPress={() => change({task: task.id, base: task.base, priority})}
                  />
                ))}
              </View>
            ) : task.priority ? (
              <Text style={s.sub}>Priority · {task.priority}</Text>
            ) : null}
            {task.evidence ? (
              <>
                <Text style={s.heading}>Recent task comments</Text>
                <Text style={s.body}>{task.evidence}</Text>
              </>
            ) : null}
            <Text style={s.sub}>Updated {task.base}</Text>
            <Button small kind="plain" label="Close task" onPress={() => select(undefined)} />
          </View>
        ) : (
          <Choice
            key={task.id}
            title={task.title}
            icon="projects"
            hint={[task.status, dependencies.length ? `${dependencies.length} dependencies` : ''].filter(Boolean).join(' · ')}
            open={() => select(task.id)}
          />
        );
      })}
    </>
  );
}
