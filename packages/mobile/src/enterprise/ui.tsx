import {createContext, useContext} from 'react';
import {Pressable, StyleSheet, Text, View} from 'react-native';
import {Icon, type IconName} from '../components/Icon';
import {radius, space, themed, type, useTheme} from '../theme';
export function Choice({
  title,
  hint,
  icon,
  open,
}: {
  title: string;
  hint: string;
  icon: IconName;
  open: () => void;
}) {
  const s = useStyles(),
    c = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={hint}
      onPress={open}
      style={({pressed}) => [s.choice, pressed && {backgroundColor: c.raised}]}
    >
      <View style={s.tile}>
        <Icon name={icon} size={22} color={c.accent} />
      </View>
      <View style={{flex: 1, gap: 4}}>
        <Text style={s.heading}>{title}</Text>
        {hint ? <Text style={s.sub}>{hint}</Text> : null}
      </View>
      <Icon name="chevR" size={16} color={c.muted} />
    </Pressable>
  );
}

const useRegular = themed((c) =>
  StyleSheet.create({
    screen: {flex: 1, backgroundColor: c.background},
    entry: {
      padding: space.margin,
      gap: space.l,
      maxWidth: 540,
      width: '100%',
      alignSelf: 'center',
      flexGrow: 1,
      justifyContent: 'center',
    },
    content: {padding: space.margin, gap: space.m, maxWidth: 760, width: '100%', alignSelf: 'center'},
    row: {flexDirection: 'row', alignItems: 'center', gap: space.s, flexWrap: 'wrap'},
    choice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: space.m,
      padding: space.l,
      borderRadius: radius.card,
      backgroundColor: c.surface,
    },
    tile: {backgroundColor: c.accentTint, borderRadius: 14, padding: 10},
    card: {padding: space.l, gap: space.s, borderRadius: radius.well, backgroundColor: c.surface},
    brand: {...type.title2, color: c.text},
    title: {...type.title1, color: c.text, marginVertical: space.s},
    heading: {...type.headline, color: c.text},
    body: {...type.body, color: c.text},
    sub: {...type.subhead, color: c.muted},
    error: {...type.subhead, color: c.danger},
    field: {
      ...type.body,
      color: c.text,
      minHeight: 50,
      maxHeight: 150,
      borderRadius: radius.well,
      padding: space.m,
      backgroundColor: c.surface,
      borderWidth: 1,
      borderColor: c.control,
    },
  }),
);

export const Compact = createContext(false);
export const LargeText = createContext(false);
function scaled<T extends object>(styles: T): T {
  return Object.fromEntries(
    Object.entries(styles).map(([name, style]) => {
      if (!style || typeof style !== 'object' || typeof style.fontSize !== 'number') return [name, style];
      const next = {...style, fontSize: Math.round(style.fontSize * 1.15)};
      if (typeof style.lineHeight === 'number') next.lineHeight = Math.round(style.lineHeight * 1.15);
      return [name, next];
    })
  ) as T;
}
export function useStyles() {
  const regular = useRegular();
  const compact = useContext(Compact),
    large = useContext(LargeText);
  const styles = large ? scaled(regular) : regular;
  if (!compact) return styles;
  return {
    ...styles,
    content: {...styles.content, gap: space.s},
    card: {...styles.card, padding: space.m, gap: space.xs},
    choice: {...styles.choice, padding: space.m},
  };
}
