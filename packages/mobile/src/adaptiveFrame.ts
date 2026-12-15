import {useRef,useState,type ComponentRef} from 'react';
import {useWindowDimensions,type LayoutChangeEvent,type View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {foldForLayout,useWindowLayout,type FoldingFeature} from './folding';

export interface Frame {width:number;height:number;x:number;y:number}
/** Android fold bounds are relative to the app window, not the navigation header. */
export function paneGeometry(frame:Frame,fold?:FoldingFeature){
  const {width,height,x,y}=frame;
  const vertical=fold?.orientation==='vertical';
  const start=fold?(vertical?fold.bounds.left-x:fold.bounds.top-y):0;
  const end=fold?(vertical?fold.bounds.right-x:fold.bounds.bottom-y):0;
  const extent=vertical?width:height;
  if(fold&&start>0&&end>=start&&end<extent){
    const gap=end-start+16;
    if(vertical&&start>=248&&width-end>=280)return {rail:start-8,gap,top:0,inset:0};
    if(!vertical&&start>=160&&height-end>=120)return {rail:0,gap,top:start-8,inset:0};
    if(vertical)return {rail:0,gap:0,top:0,inset:width-end>=start?end+8:start-8-width};
  }
  return {rail:width>=720&&height>=480?Math.min(340,Math.floor(width*.34)):0,gap:0,top:0,inset:0};
}

export function useAdaptiveFrame(){
  const {width,height}=useWindowDimensions();
  const ref=useRef<ComponentRef<typeof View>>(null);
  const [frame,setFrame]=useState<Frame>({width,height,x:0,y:0});
  const fold=foldForLayout(useWindowLayout());
  const safe=useSafeAreaInsets();
  function onLayout(e:LayoutChangeEvent){
    const {width,height}=e.nativeEvent.layout;
    setFrame(old=>({...old,width,height}));
    ref.current?.measureInWindow?.((x,y,w,h)=>{if(w&&h)setFrame({width:w,height:h,x,y});});
  }
  const panes=paneGeometry(frame,fold);
  // A single document stays on the larger side. Two-pane views can use both.
  const single=fold?.orientation==='vertical'&&panes.gap
    ? (frame.width-panes.rail-panes.gap>=panes.rail?panes.rail+panes.gap:panes.rail-frame.width)
    : panes.inset;
  const singleStyle={paddingLeft:Math.max(safe.left,single),paddingRight:Math.max(safe.right,-single),
    paddingTop:panes.top?panes.top+panes.gap:0};
  return {ref,onLayout,frame,safe,fold,singleStyle,...panes};
}
