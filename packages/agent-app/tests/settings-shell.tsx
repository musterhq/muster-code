import {check} from './dom-check.ts';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {setTimeout as delay} from 'node:timers/promises';
const require=createRequire(import.meta.url);
const {parseHTML}=require('linkedom');
const {window}=parseHTML('<html><body><div id="root"></div></body></html>');
const store=new Map<string,string>();
Object.assign(globalThis,{
  window,document:window.document,HTMLElement:window.HTMLElement,Element:window.Element,
  // diff-preferences.ts dispatches a same-realm CustomEvent on `window`; linkedom's dispatchEvent
  // rejects a cross-realm Event, so the global constructor must be linkedom's own here.
  CustomEvent:window.CustomEvent,Event:window.Event,
  localStorage:{getItem:(k:string)=>store.has(k)?store.get(k)!:null,setItem:(k:string,v:string)=>{store.set(k,v);},removeItem:(k:string)=>{store.delete(k);}},
  requestAnimationFrame:(cb:any)=>setTimeout(cb,0),cancelAnimationFrame:clearTimeout,
});
const calls:{command:string;input:any}[]=[];
const settingsValues:any={
  'general.sendKey':'enter','general.spellcheck':true,'appearance.textSize':100,
  'appearance.theme':'dark','appearance.lightTheme':'muster-light','appearance.darkTheme':'muster-dark','appearance.customThemes':[],'appearance.reducedMotion':'system','appearance.reducedTransparency':'system','chat.inlineDiffs':true,
};
const memoryConfig:any={endpoint:'http://localhost:8888',hasApiKey:false,keyStorage:'none',autoRecall:true,autoRetain:'ask',source:'app'};
window.muster={
  subscribe(){return()=>{};},
  async invoke(command:string,input:any){
    calls.push({command,input});
    if(command==='settings.get')return {values:settingsValues};
    if(command==='settings.set'){Object.assign(settingsValues,{[input.key]:input.value});return {values:settingsValues};}
    if(command==='providers.list')return [{id:'codex',name:'Codex',available:true,identityMasked:'',models:[{id:'gpt-6',name:'GPT-6',efforts:['low','high'],defaultEffort:'high'}]},{id:'off',name:'Off',available:false,identityMasked:'',models:[{id:'x',name:'Hidden'}]}];
    if(command==='providers.usage')return [];
    const cli={tool:'codex',label:'Test CLI',installed:{version:'1.0.0',managed:true},activeSessions:1,latest:'1.1.0',checkedAt:new Date().toISOString(),updateAvailable:true};
    if(command==='providers.cli.status')return [{...cli,latest:null,checkedAt:null,updateAvailable:false}];
    if(command==='providers.cli.check'||command==='providers.cli.cancel')return cli;
    if(command==='providers.cli.update')return {outcome:'deferred',status:{...cli,pending:{version:'1.1.0'}}};
    if(command==='settings.diagnostics')return {collectedAt:new Date().toISOString(),app:{name:'Muster Agent',version:'0.0.0'},electron:null,chrome:null,node:process.version,platform:'darwin',arch:'arm64',osRelease:'',coreLifecycle:null,dataDir:'/data',logPath:'/data/logs/runtime.log',uptimeSeconds:1,processes:[],redactedText:''};
    if(command==='settings.storage')return {dataDir:'/data',total:0,categories:[]};
    if(command==='memory.config.get')return memoryConfig;
    if(command==='memory.config.set'){Object.assign(memoryConfig,input);return memoryConfig;}
    return undefined;
  },
} as any;

// Every 'settings.*' import must go through the same store so `state.screen`/`state.settingsSection`
// stay in sync regardless of entry point (sidebar Settings, Accounts & providers, app menu).
const {openAppSettings,openProvidersTab,getState}=await import('../src/renderer/store');
assert.equal(getState().screen,'work');
openProvidersTab();
assert.deepEqual({screen:getState().screen,section:getState().settingsSection},{screen:'settings',section:'providers'},'Accounts & providers opens the same Settings shell, on the Providers section');
openAppSettings();
assert.equal(getState().settingsSection,'providers','the app-menu Settings entry point (no section) reopens the same shell on its last section');
openAppSettings('general');
assert.deepEqual({screen:getState().screen,section:getState().settingsSection},{screen:'settings',section:'general'});

const React=await import('react');
const {createRoot}=await import('react-dom/client');
const {PreferencesScreen}=await import('../src/renderer/components/PreferencesScreen');
const errors:unknown[]=[];
const root=createRoot(document.getElementById('root')!,{onUncaughtError:error=>errors.push(error)});
root.render(<PreferencesScreen/>);await delay(60);
assert.equal(errors.length,0,String(errors[0]??''));

const nav=()=>Array.from(document.querySelectorAll('.settings-nav-item')) as HTMLButtonElement[];
const navLabels=()=>nav().map(el=>el.textContent);
assert.deepEqual(navLabels(),['General','Appearance','Chat','Providers','Models','Memory','Skills & plugins','Environments','Automations','Integrations','Shortcuts','Diagnostics','Storage'],'every real section is one consistent shell, not a one-setting page');
const go=(id:string)=>{(nav().find(el=>el.dataset.section===id) as HTMLButtonElement).click();};

// General: real, live settings (not placeholders) — a send-key choice, a working export/import pair,
// and toggling one persists through the runtime settings command, not just local UI state.
assert.match(document.body.textContent!,/Send messages with/);
assert.match(document.body.textContent!,/Export settings/);
// Spec: MUS-SPEC-15-975A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-975a)
await check('screen sharing masks streamed text and fields without rewriting them',async()=>{
  const toggle=()=>document.querySelector<HTMLButtonElement>('[aria-label="Mask sensitive text"]');
  assert.equal(!!toggle(),true,'General offers window-only screen masking');
  const field=document.createElement('textarea');
  const line=document.createElement('p');
  line.innerHTML='Contact <code>demo@<strong>example.org</strong></code>';
  document.body.append(field,line);
  const original=line.innerHTML;
  assert.equal(line.hasAttribute('data-sharing-mask'),false);
  toggle()!.click();await delay(25);
  assert.equal(line.hasAttribute('data-sharing-mask'),true,'split address covered before first paint');
  assert.equal(line.innerHTML,original);
  field.value='DEMO_TOKEN=fictional-example';field.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(field.hasAttribute('data-sharing-mask'),true);
  assert.equal(field.value,'DEMO_TOKEN=fictional-example');
  field.value='ordinary text';field.dispatchEvent(new window.Event('input',{bubbles:true}));
  assert.equal(field.hasAttribute('data-sharing-mask'),false);
  line.textContent='public';await delay(10);
  assert.equal(line.hasAttribute('data-sharing-mask'),false);
  line.append(' 192.0.2.1');await delay(10);
  assert.equal(line.hasAttribute('data-sharing-mask'),true);
  toggle()!.click();await delay(15);
  assert.equal(line.hasAttribute('data-sharing-mask'),false);
  assert.equal(line.textContent,'public 192.0.2.1');
  assert.equal([...store.values()].join('').includes('fictional-example'),false);
  const find={};const registry=new Map<string,unknown>([['find',find]]);
  Object.assign(window,{CSS:{...window.CSS,highlights:registry},Highlight:class extends Set {},StaticRange:class {constructor(init:any){Object.assign(this,init);}}});
  line.innerHTML=original;toggle()!.click();await delay(15);
  const ranges=()=>Array.from((registry.get('muster-sharing') as Set<StaticRange>)??[]).filter(r=>line.contains(r.startContainer));
  assert.equal(ranges().map(r=>r.startContainer.textContent?.slice(r.startOffset,r.endOffset)).join(''),'demo@example.org');
  assert.equal(line.querySelectorAll('strong').length,1);
  line.remove();await delay(15);
  assert.equal(ranges().length,0);
  toggle()!.click();await delay(15);
  assert.equal(registry.has('muster-sharing'),false);
  assert.equal(registry.get('find')===find,true);
  field.remove();
});
// Spec: MUS-SPEC-15-995A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-995a)
await check('app preferences group the navigation and leave setup available on demand',async()=>{
  assert.ok(document.querySelectorAll('.settings-nav-group').length>=3,'sections are still one flat list');
  const setup=document.querySelector('details.settings-checklist')!;
  assert.ok(setup && !setup.hasAttribute('open'),'setup takes over the page');
  assert.equal(document.querySelectorAll('.settings-checklist summary').length,1);
  assert.ok(document.querySelector('[aria-label="Check spelling"]'));
  assert.equal(!!setup.querySelector('[data-testid="setup-checklist"]'),false,'no background setup probes until opened');
  Object.defineProperty(setup,'open',{value:true,configurable:true});
  setup.setAttribute('open','');setup.dispatchEvent(new window.Event('toggle'));await delay(50);
  assert.ok(setup.querySelector('[data-testid="setup-checklist"]'));
});
// Spec: MUS-SPEC-15-1005A (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1005a)
await check('general preferences reveal scope on demand and offer compact navigation',async()=>{
  const info=document.querySelector<HTMLButtonElement>('[aria-label="Details for Check spelling"]');
  assert.ok(info);
  assert.equal(info.getAttribute('aria-expanded'),'false');
  info.click();await delay(20);
  assert.equal(info.getAttribute('aria-expanded'),'true');
  assert.match(info.closest('.preference-row')!.textContent!,/Built-in default/);
  assert.ok(document.querySelector('select[aria-label="Settings section"]'));
  assert.ok(document.querySelector('[aria-label="Enable mobile companion"]'));
});
const spellcheckSwitch=Array.from(document.querySelectorAll('.preference-switch')).find(el=>el.getAttribute('aria-label')==='Check spelling') as HTMLButtonElement;
assert.equal(spellcheckSwitch.getAttribute('aria-checked'),'true','spellcheck on by default');
spellcheckSwitch.click();await delay(10);
assert.equal(spellcheckSwitch.getAttribute('aria-checked'),'false','spellcheck off after click');
assert.ok(calls.some(call=>call.command==='settings.set'&&call.input.key==='general.spellcheck'&&call.input.value===false),'the row is wired to the real settings.set command, not a decorative control');

// Default model: a real provider + model + reasoning picker listing only ready providers, saved through settings.set.
const modelTrigger=document.querySelector('.default-model-trigger') as HTMLButtonElement;
assert.match(modelTrigger.textContent!,/Built-in default/);
modelTrigger.click();await delay(10);
const modelOptions=()=>Array.from(document.querySelectorAll('.model-picker-list [role="option"]')) as HTMLButtonElement[];
assert.deepEqual(modelOptions().map(el=>el.textContent),['Built-in default','GPT-6'],'only ready providers\' models are offered');
modelOptions()[1]!.click();await delay(10);
assert.deepEqual(settingsValues['general.defaultModel'],{providerId:'codex',model:'gpt-6'});
const low=Array.from(document.querySelectorAll('.model-picker-segments button')).find(el=>el.textContent==='Light') as HTMLButtonElement;
low.click();await delay(10);
assert.deepEqual(settingsValues['general.defaultModel'],{providerId:'codex',model:'gpt-6',effort:'low'},'reasoning effort saves with the model');
assert.match((document.querySelector('.default-model-trigger') as HTMLElement).textContent!,/GPT-6.*Light/);
// Keyboard: the listbox has roving focus — opening lands on the current choice, arrows move, Home/End jump.
{
  // linkedom tracks no focus: a local shim for this block, removed again at its end.
  let focused:any=null;const originalFocus=window.HTMLElement.prototype.focus;
  window.HTMLElement.prototype.focus=function(){focused=this;};
  Object.defineProperty(window.document,'activeElement',{configurable:true,get:()=>focused??window.document.body});
  const listKey=(name:string)=>{const target=focused??document.querySelector('.model-picker-list')!;const event=new window.Event('keydown',{bubbles:true,cancelable:true});Object.defineProperty(event,'key',{value:name});target.dispatchEvent(event);};
  const focusedOption=()=>modelOptions().indexOf(focused);
  modelTrigger.click();await delay(10); // close
  modelTrigger.click();await delay(10); // reopen
  assert.equal(focusedOption(),1,'opening focuses the selected option');
  listKey('ArrowDown');await delay(0);
  assert.equal(focusedOption(),0,'ArrowDown wraps from the last option to the first');
  listKey('End');await delay(0);
  assert.equal(focusedOption(),1);
  listKey('ArrowUp');await delay(0);
  assert.equal(focusedOption(),0);
  assert.ok(modelOptions().every(option=>option.getAttribute('tabindex')==='-1'),'options stay out of the Tab order');
  modelTrigger.click();await delay(10);
  window.HTMLElement.prototype.focus=originalFocus;
  delete (window.document as any).activeElement;
}

// Appearance: text size, motion/transparency overrides, and the summary card's real, wired toggle.
go('appearance');await delay(10);
assert.match(document.body.textContent!,/Show summary card/);
const allSwitches=Array.from(document.querySelectorAll('.preference-switch'));
const summarySwitch=allSwitches.find(el=>el.getAttribute('aria-label')==='Show summary card') as HTMLButtonElement;
assert.equal(summarySwitch.getAttribute('aria-checked'),'true','the summary card is visible by default');
summarySwitch.click();await delay(10);
assert.equal(summarySwitch.getAttribute('aria-checked'),'false','summary card hidden after click');
assert.equal(store.get('muster.summaryHidden'),'true','the toggle persists through the same store the summary card reads');
summarySwitch.click();await delay(10);
assert.equal(store.get('muster.summaryHidden'),'false');


// Spec: MUS-SPEC-15-1005B (docs/spec/clauses/15-settings-and-themes.md#mus-spec-15-1005b)
await check('appearance previews the selected themes before opening the palette',async()=>{
  const previews=document.querySelectorAll('details.pref-palette');
  assert.equal(previews.length,2);
  assert.match(previews[0].querySelector('summary')!.textContent!,/Muster Light/);
  assert.match(previews[1].querySelector('summary')!.textContent!,/Muster Dark/);
  assert.ok(!previews[1].hasAttribute('open'));
  previews[1].setAttribute('open','');
  assert.ok(previews[1].querySelector('.theme-option[aria-checked=true]'));
  previews[1].removeAttribute('open');
});
// #324 colour themes: a swatch picker per appearance, wired to settings.set; stock Muster Light/Dark are the defaults.
const picker=(label:string)=>document.querySelector(`.theme-picker[aria-label="${label}"]`) as HTMLElement;
const names=(label:string)=>Array.from(picker(label).querySelectorAll('.theme-option-name')).map(el=>el.textContent);
assert.deepEqual(names('Light theme'),['Muster Light','High Contrast Light','Solarized Light','Warm Sepia','Chalk','Daylight','Indigo Day','Linen','Stone','Ember Light','Pure White']);
assert.deepEqual(names('Dark theme'),['Muster Dark','High Contrast Dark','Solarized Dark','GitHub Dark','Charcoal','Midnight','Indigo Night','Deep Navy','Phosphor','Ink','Slate','Ember Dark','Aubergine','Moss','Pure Black','Studio']);
assert.equal((picker('Dark theme').querySelector('[aria-checked="true"] .theme-option-name') as HTMLElement).textContent,'Muster Dark','the stock theme is the default selection');
(Array.from(picker('Dark theme').querySelectorAll('button')).find(el=>el.textContent?.endsWith('GitHub Dark')) as HTMLButtonElement).click();await delay(10);
assert.ok(calls.some(call=>call.command==='settings.set'&&call.input.key==='appearance.darkTheme'&&call.input.value==='github-dark'),'choosing a theme goes through settings.set');
assert.match(document.body.textContent!,/Import VS Code theme/);

// Chat: inline diffs plus the real global diff defaults (split/unified, wrap, ignore whitespace, full file, text size).
go('chat');await delay(10);
assert.match(document.body.textContent!,/Diff view defaults/);
const diffLayout=Array.from(document.querySelectorAll('.preference-segmented')).find(el=>el.getAttribute('aria-label')==='Diff layout') as HTMLElement;
const splitButton=Array.from(diffLayout.querySelectorAll('button')).find(el=>el.textContent==='Split') as HTMLButtonElement;
assert.equal(splitButton.getAttribute('aria-checked'),'false','unified is the default diff layout');
splitButton.click();await delay(10);
assert.equal(splitButton.getAttribute('aria-checked'),'true','split after click');
assert.equal(JSON.parse(store.get('muster.diff.preferences')!).split,true,'the diff default is the same preference every diff pane reads');

// Providers is embedded in the same shell (no separate full-screen route), reached at its section.
go('providers');await delay(10);
assert.ok(document.querySelector('.settings-embed-providers'),'Providers renders inside the settings shell');
// Spec: MUS-SPEC-03-975A (docs/spec/clauses/03-providers-models-and-accounts.md#mus-spec-03-975a)
await check('a deferred CLI update authorizes only the displayed release', async()=>{
  const requests=(action:string)=>calls.filter(c=>c.command===`providers.cli.${action}`);
  const press=async(label:string)=>{
    const button=Array.from(document.querySelectorAll<HTMLButtonElement>('.cli-row button')).find(el=>el.textContent===label);
    assert.equal(!!button,true,`missing ${label}`);button!.click();await delay(20);
  };
  await delay(35);
  assert.equal(requests('check').length,0);
  await press('Check');
  assert.equal(requests('update').length,0);
  assert.equal(document.querySelector('.cli-row')?.textContent?.includes('1.1.0 available'),true);
  await press('Update after runs');
  assert.equal(requests('update').length,1);
  assert.equal(requests('update')[0].input.tool,'codex');
  assert.equal(requests('update')[0].input.version,'1.1.0','only the selected release was authorized');
  await press('Cancel update');
  assert.equal(requests('cancel')[0].input.tool,'codex');
  assert.equal(requests('update').length,1);
});
assert.equal(getState().screen,'settings','opening Providers never leaves the settings shell');

// Memory: the Hindsight endpoint and auto-retain setting are surfaced with their live value directly
// in the section, the same as every other row, not only behind the 'Open Memory' link-out.
go('memory');await delay(10);
assert.match(document.body.textContent!,/localhost:8888/,'the live Hindsight endpoint shows in the section itself');
const recallSwitch=Array.from(document.querySelectorAll('.preference-switch')).find(el=>el.getAttribute('aria-label')==='Use memory in agent runs') as HTMLButtonElement;
assert.equal(recallSwitch.getAttribute('aria-checked'),'true','auto-recall on by default from the live config');
recallSwitch.click();await delay(10);
assert.equal(recallSwitch.getAttribute('aria-checked'),'false','off after click');
assert.ok(calls.some(call=>call.command==='memory.config.set'&&call.input.autoRecall===false),'the row is wired to the real memory.config.set command, not local-only UI state');

// The nav is filtered by the same filterSections() the search box calls onChange (unit-tested with
// full search-term coverage in tests/settings.test.ts); here we only check the box itself is real and wired.
const search=document.querySelector('.settings-search input') as HTMLInputElement;
assert.equal(search.getAttribute('aria-label'),'Search settings');
assert.equal(search.getAttribute('type'),'search');

console.log('settings-shell: ok');
