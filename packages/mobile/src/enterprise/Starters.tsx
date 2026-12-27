import {Pressable, Text, View} from 'react-native';
import {starters, type StarterSource} from '../../../agent-app/src/shared/workspace-starters.ts';
import {useTheme} from '../theme';
import {useStyles} from './ui';

export function Starters({space, use}: {space: StarterSource; use: (prompt: string) => void}) {
  const s = useStyles(),
    c = useTheme();
  const list = starters(space);
  if (!list.length) return null;
  return (
    <View
      accessibilityLabel="Suggested prompts"
      style={{flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', gap: 8, paddingHorizontal: 12}}
    >
      {list.map((item) => (
        <Pressable
          key={item.id}
          accessibilityRole="button"
          accessibilityLabel={item.label}
          accessibilityHint="Adds this suggestion to the message box"
          onPress={() => use(item.prompt)}
          style={[s.row, {borderWidth: 1, borderColor: c.border, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 8, minHeight: 36, flexShrink: 1}]}
        >
          <Text style={s.sub} numberOfLines={2}>
            {item.label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
