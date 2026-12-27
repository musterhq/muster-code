// Isolated Settings review surface for #1088. No accounts or runtime.
import {createRoot} from 'react-dom/client';
import {applyThemeTokens,MUSTER_DARK,MUSTER_LIGHT} from '../src/shared/theme';
import '../src/renderer/styles.css';
const [theme,role] = location.hash.slice(1).split(',');
document.documentElement.dataset.theme=theme;
applyThemeTokens(document.documentElement,theme==='dark'?MUSTER_DARK:MUSTER_LIGHT);
Object.assign(window,{
  muster:{host:'web',subscribe:()=>()=>{},async invoke(){return {values:{}};}},
  musterServer:{ready:Promise.resolve(),info:()=>({user:{role}}),async invoke(){
    return {engine:'hindsight',account:null,effective:'hindsight',locked:false,
      workspaces:[{projectId:'one',name:'Finance',restriction:'local',effective:'local',canManage:role!=='member'},
        {projectId:'two',name:'Engineering',restriction:null,effective:'hindsight',canManage:role==='admin'}]};
  }}
});
const {openAppSettings}=await import('../src/renderer/store');
openAppSettings('memory');
const {PreferencesScreen}=await import('../src/renderer/components/PreferencesScreen');
createRoot(document.getElementById('root')!).render(<PreferencesScreen/>);
