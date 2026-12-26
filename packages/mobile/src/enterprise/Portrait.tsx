import {View} from 'react-native';
import {Path, Svg} from 'react-native-svg';
import {useTheme} from '../theme';

// A fixed set of local marks. The site supplies a key, never an image URL.
const art = {
  spark: ['accent', 'M10 3 Q11 11 18 12 Q11 13 10 21 Q9 13 2 12 Q9 11 10 3Z M19 2 V8 M16 5 H22'],
  compass: [
    'accent',
    'M21 12 A9 9 0 1 1 3 12 A9 9 0 1 1 21 12 M16.5 7.5 L13.5 13.5 7.5 16.5 10.5 10.5Z M10.5 10.5 L13.5 13.5',
  ],
  leaf: ['success', 'M20 3 C18 6 8 3 5 10 C2 20 13 22 18 16 C21 12 20 8 20 3 Z M3 21 L15 10 M10 14 L10 10'],
  fox: [
    'warning',
    'M3 4 L9 8 Q12 7 15 8 L21 4 19 13 21 15 12 21 3 15 5 13Z M7 13 L9 14 M17 13 L15 14 M11 18 H13',
  ],
  owl: [
    'accent',
    'M4 4 L9 7 H15 L20 4 V12 Q20 19 12 21 Q4 19 4 12Z M6 12 A3 3 0 1 0 12 12 A3 3 0 1 0 6 12 M12 12 A3 3 0 1 0 18 12 A3 3 0 1 0 12 12 M11 16 L12 17 13 16 M9 12h.1 M15 12h.1',
  ],
  mountain: ['success', 'M2 19 L10 5 15 14 18 9 23 19Z M7 11 L9 12 11 10 13 11 M15 14 L17 17'],
  sun: [
    'warning',
    'M17 12 A5 5 0 1 1 7 12 A5 5 0 1 1 17 12 M12 2 V4 M12 20 V22 M2 12 H4 M20 12 H22 M5 5 L6.5 6.5 M17.5 17.5 L19 19 M5 19 L6.5 17.5 M17.5 6.5 L19 5',
  ],
  bolt: ['warning', 'M14 2 L4 14 H11 L10 22 20 10 H13Z'],
} as const;
export function Portrait({avatar, size = 32}: {avatar: string; size?: number}) {
  const c = useTheme();
  const key = Object.prototype.hasOwnProperty.call(art, avatar) ? (avatar as keyof typeof art) : 'spark';
  const [color, path] = art[key];
  return (
    <View
      testID={'agent-portrait-' + key}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        height: size,
        width: size,
        borderRadius: size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: c[`${color}Tint`],
      }}
    >
      <Svg width={size * 0.68} height={size * 0.68} viewBox="0 0 24 24">
        <Path
          d={path}
          stroke={c[color]}
          strokeWidth={1.8}
          fill="none"
          strokeLinejoin="round"
          strokeLinecap="round"
        />
      </Svg>
    </View>
  );
}
