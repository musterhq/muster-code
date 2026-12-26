import {Image} from 'react-native';

import {agentAvatarImages as portraits} from '../components/agentAvatarImages';

// A site selects a local portrait by key. It cannot supply an image URL.
export function Portrait({avatar, size = 32}: {avatar: string; size?: number}) {
  const key = Object.prototype.hasOwnProperty.call(portraits, avatar)
    ? (avatar as keyof typeof portraits)
    : 'robot';
  return (
    <Image
      testID={'agent-portrait-' + key}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      source={portraits[key]}
      resizeMode="contain"
      style={{width: size, height: size}}
    />
  );
}
