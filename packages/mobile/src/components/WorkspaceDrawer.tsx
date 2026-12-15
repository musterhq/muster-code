import {useEffect, useMemo, useRef, type ReactNode} from 'react';
import {Animated, Modal, PanResponder, Pressable, StyleSheet, useWindowDimensions, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useReduceMotion} from '../motion';
import {space, themed, useTheme} from '../theme';

/** A content-agnostic left workspace drawer. Routing and drawer contents stay with the host screen. */
export function WorkspaceDrawer({open, onClose, children}: {open: boolean; onClose(): void; children: ReactNode}) {
  const c = useTheme(), styles = useStyles(), insets = useSafeAreaInsets(), {width} = useWindowDimensions();
  const drawerWidth = Math.min(340, Math.max(0, width - 36));
  const progress = useRef(new Animated.Value(open ? 0 : -drawerWidth)).current;
  const reduce = useReduceMotion();
  useEffect(() => {
    if(reduce){progress.setValue(0);return;}
    Animated.timing(progress, {toValue: open ? 0 : -drawerWidth, duration: reduce ? 150 : 220, useNativeDriver: true}).start();
  }, [drawerWidth, open, progress, reduce]);
  const responder = useMemo(() => PanResponder.create({
    onMoveShouldSetPanResponder: (_, gesture) => gesture.dx < -8 && Math.abs(gesture.dx) > Math.abs(gesture.dy),
    onPanResponderMove: (_, gesture) => progress.setValue(Math.max(-drawerWidth, Math.min(0, gesture.dx))),
    onPanResponderTerminate: () => progress.setValue(0),
    onPanResponderRelease: (_, gesture) => {
      if (gesture.dx < -drawerWidth * 0.28 || gesture.vx < -0.6) {
        if(reduce){onClose();return;}
        Animated.timing(progress, {toValue: -drawerWidth, duration: reduce ? 150 : 140, useNativeDriver: true}).start(({finished}) => { if (finished) onClose(); });
      } else Animated.spring(progress, {toValue: 0, useNativeDriver: true, ...(!reduce ? {damping: 24, stiffness: 280, mass: 0.7} : {duration: 150})}).start();
    },
  }), [drawerWidth, onClose, progress, reduce]);
  if (!open) return null;
  return <Modal visible={open} transparent animationType={reduce?"fade":"none"} onRequestClose={onClose} statusBarTranslucent>
    <View style={styles.root} testID="workspace-drawer">
      <Pressable accessibilityRole="button" accessibilityLabel="Close workspace drawer" style={styles.scrim} onPress={onClose} />
      <Animated.View {...responder.panHandlers} testID="workspace-drawer-panel" style={[styles.panel, {width: drawerWidth,paddingLeft:space.card+insets.left, paddingTop: insets.top + space.s, paddingBottom: insets.bottom + space.s, transform: [{translateX: progress}]}]}>{children}</Animated.View>
    </View>
  </Modal>;
}
const useStyles = themed(c => StyleSheet.create({
  root: {flex: 1, flexDirection: 'row'},
  scrim: {...StyleSheet.absoluteFill, backgroundColor: c.scrim},
  panel: {height: '100%', backgroundColor: c.surface, paddingHorizontal: space.card, shadowColor: '#000', shadowOpacity: 0.24, shadowRadius: 18, shadowOffset: {width: 6, height: 0}, elevation: 10},
}));
