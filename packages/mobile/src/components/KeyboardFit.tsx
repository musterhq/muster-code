import type {ReactNode} from 'react';
import {KeyboardAvoidingView, Platform, type StyleProp, type ViewStyle} from 'react-native';
import {useReanimatedKeyboardAnimation, useWindowDimensions} from 'react-native-keyboard-controller';
import Animated, {measure, useAnimatedRef, useAnimatedStyle} from 'react-native-reanimated';

type Fit={style?:StyleProp<ViewStyle>;offset?:number;children:ReactNode};

/** How far a view must give way: the part of it that lies under the keyboard. */
export function overlap(top:number,height:number,keyboard:number,windowHeight:number){
  'worklet';
  return keyboard>0?Math.max(0,top+height-(windowHeight-keyboard)):0;
}

/** Keeps a screen's fields and buttons above the keyboard. Android draws the app edge to edge and no longer shrinks the window
 * when the keyboard opens, so without this the keyboard covers whatever sits at the bottom. `offset` is what lies above the
 * screen on iOS; Android measures it. */
export function KeyboardFit(props:Fit){return Platform.OS==='android'?<AndroidFit {...props}/>:<KeyboardAvoidingView testID="keyboard-fit" style={props.style} behavior="padding" keyboardVerticalOffset={props.offset??0}>{props.children}</KeyboardAvoidingView>;}

/** Measured while the keyboard moves, not on layout: a screen is laid out before it is attached, and then reads as starting at 0. */
function AndroidFit({style,children}:Fit){
  const view=useAnimatedRef<Animated.View>(),keyboard=useReanimatedKeyboardAnimation(),{height}=useWindowDimensions();
  const room=useAnimatedStyle(()=>{
    const open=-keyboard.height.value;
    const at=open>0?measure(view):null;
    return {paddingBottom:at?overlap(at.pageY,at.height,open,height):0};
  });
  return <Animated.View ref={view} testID="keyboard-fit" style={[style,room]}>{children}</Animated.View>;
}
