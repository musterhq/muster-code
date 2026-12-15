import {View} from 'react-native';
import {Circle,Path,Svg} from 'react-native-svg';
import {useTheme} from '../theme';
export function MusterMark({size=28}:{size?:number}){
  const c=useTheme();
  return <View testID="muster-mark" accessibilityLabel="Muster" accessibilityRole="image">
    <Svg width={size} height={size} viewBox="0 0 512 512" fill="none" stroke={c.text} strokeWidth={44}>
      <Path d="M204 0 V104 A100 100 0 0 1 104 204 H0 M308 0 V104 A100 100 0 0 0 408 204 H512 M204 512 V408 A100 100 0 0 0 104 308 H0 M308 512 V408 A100 100 0 0 1 408 308 H512"/>
      <Circle cx={256} cy={256} r={50} stroke="none" fill="#5B4BFF"/>
    </Svg>
  </View>;
}
