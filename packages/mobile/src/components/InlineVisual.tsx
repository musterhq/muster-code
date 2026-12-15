import {useMemo,useState} from 'react';
import {Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Circle, Line, Polyline, Svg} from 'react-native-svg';
import {inlineWorkflow, type Workflow, type Step} from '../../../agent-app/src/shared/inline-workflow';
import {parseChartSource, type ChartPlan} from '../../../agent-app/src/shared/rich-block';
import type {Block} from '../markdown/blocks';
import {space, themed, touch, type, useTheme} from '../theme';
import {Icon, type IconName} from './Icon';

type Card=Extract<Block,{kind:'card'}>;
type Series={kind:'line';points:Array<{x:number;y:number}>;x:string;y:string;plan:ChartPlan};
type Visual=(Series|{kind:'workflow';graph:Workflow}|{kind:'bars';rows:NonNullable<ChartPlan['inlineBars']>;plan:ChartPlan}) & {description:string};

/** Display only the subset for which every value or connection is represented. */
export function visualFor(block:Card):Visual|null {
  if(block.open)return null;
  if(block.card==='diagram'){
    const graph=inlineWorkflow(block.code);
    if(!graph)return null;
    const description=graph.edges.map(e=>[graph.steps[e.from].label,e.label,graph.steps[e.to].label].filter(Boolean).join(' → ')).join('. ');
    return {kind:'workflow',graph,description};
  }
  if(block.lang!=='chart'||block.code.length>32000)return null;
  const result=parseChartSource(block.code);
  if(!result.ok)return null;
  const config=JSON.parse(block.code) as Record<string,unknown>;
  if(Object.keys(config).some(name=>!['type','title','x','y','data'].includes(name)))return null;
  if(config.type==='line'){
    const {x,y}=config;
    const {rows}=result.plan;
    if(typeof x!=='string'||typeof y!=='string'||rows.length<2||rows.length>100)return null;
    if(!rows.every(row=>Number.isFinite(row[x])&&Number.isFinite(row[y])))return null;
    const points=rows.map(row=>({x:Number(row[x]),y:Number(row[y])})).sort((a,b)=>a.x-b.x);
    if(new Set(points.map(p=>p.x)).size!==points.length)return null;
    const values=points.map(point=>point.y);
    if(!Number.isFinite(points[points.length-1].x-points[0].x)||!Number.isFinite(Math.max(...values)-Math.min(...values)))return null;
    return {kind:'line',plan:result.plan,points,x,y,description:`${y} by ${x}, ${points.length} points. Open Table for all values.`};
  }
  if(!result.plan.inlineBars)return null;
  const rows=result.plan.inlineBars;
  return {kind:'bars',plan:result.plan,rows,description:rows.map(row=>row.label+' '+row.value).join(', ')};
}

function symbol(step:Step,index:number):IconName {
  if(step.decision)return 'branch';
  if(/count|plan|list/i.test(step.label))return 'list';
  if(/check|review|test/i.test(step.label))return 'search';
  if(/run|execute|build/i.test(step.label))return 'term';
  return index===0?'file':'check';
}

export function InlineVisual({visual}:{visual:Visual}){
  const c=useTheme(),styles=useStyles();
  if(visual.kind==='line'){
    const {points,x,y}=visual;
    const values=points.map(p=>p.y),low=Math.min(...values),high=Math.max(...values);
    const start=points[0].x,end=points[points.length-1].x;
    const coords=points.map(p=>({cx:6+288*((p.x-start)/(end-start)),cy:high===low?76:144-136*((p.y-low)/(high-low))}));
    return <View style={styles.rows}>
      <Text style={styles.heading}>{visual.plan.title||y+' by '+x}</Text>
      <Text style={styles.caption}>{y} · {low===high?low:low+' to '+high}</Text>
      <Svg width="100%" height={152} viewBox="0 0 300 152" preserveAspectRatio="none" accessible={false}>
        {[8,76,144].map(at=><Line key={at} x1={6} x2={294} y1={at} y2={at} stroke={c.border} strokeDasharray="4 4"/>)}
        <Polyline points={coords.map(p=>p.cx+','+p.cy).join(' ')} stroke={c.accent} fill="none" strokeWidth={2} strokeLinejoin="round"/>
        {coords.map((point,i)=><Circle key={i} testID={'line-point-'+i} {...point} r={3} fill={c.accent}/>)}
      </Svg>
      <View style={styles.axis}><Text style={styles.caption}>{start}</Text><Text style={styles.caption}>{x}</Text><Text style={styles.caption}>{end}</Text></View>
    </View>;
  }
  if(visual.kind==='bars'){
    const max=Math.max(...visual.rows.map(row=>row.value));
    return <View style={styles.rows}>
      {!!visual.plan.title&&<Text style={styles.heading}>{visual.plan.title}</Text>}
      {visual.rows.map((row,index)=><View key={row.label} style={styles.row}>
        <Text style={styles.label}>{row.label}</Text>
        <View style={styles.track}><View testID={'bar-'+index} style={[styles.bar,{width:`${max?100*(row.value/max):0}%`}]}/></View>
        <Text style={styles.value}>{row.value}</Text>
      </View>)}
    </View>;
  }
  const {steps,edges,fork}=visual.graph;
  const chain=fork<0?steps:steps.slice(0,fork+1);
  const back=edges.find(e=>e.to<e.from);
  const colors=[c.accent,c.success,c.warning,c.accent,c.success,c.muted];
  const node=(step:Step,index:number)=><View key={step.id} style={styles.node}>
    <Icon name={symbol(step,index)} color={colors[index]} size={19} stroke={1.8}/>
    <Text style={styles.nodeLabel}>{step.label}</Text>
  </View>;
  return <View style={styles.flow}>
    {chain.map((step,index)=><View key={step.id}>
      {!!index&&<View style={styles.arrow}><Icon name="chevD" color={c.muted} size={15}/></View>}
      {node(step,index)}
    </View>)}
    {fork>=0&&<View style={styles.branches}>
      {edges.filter(e=>e.from===fork).map(edge=><View key={edge.to} style={styles.branch}>
        <View style={styles.direction}><Icon name="chevD" size={14} color={c.muted}/>{!!edge.label&&<Text style={styles.caption}>{edge.label}</Text>}</View>
        {node(steps[edge.to],edge.to)}
        {back?.from===edge.to&&<Text style={styles.caption}>Return to {steps[back.to].label}</Text>}
      </View>)}
    </View>}
  </View>;
}

export function VisualDetail({block}:{block:Card}){
  const styles=useStyles();
  const visual=useMemo(()=>visualFor(block),[block]);
  const [mode,select]=useState('Chart');
  const chart=visual&&visual.kind!=='workflow'?visual:null;
  return <>
    {chart&&<View accessibilityRole="tablist" style={styles.tabs}>
      {['Chart','Table','Source'].map(option=><Pressable key={option} accessibilityRole="tab" accessibilityState={{selected:mode===option}}
        onPress={()=>select(option)} style={[styles.tab,mode===option&&styles.selected]}><Text style={styles.text}>{option}</Text></Pressable>)}
    </View>}
    <ScrollView contentContainerStyle={styles.detail}>
      {visual&&(!chart||mode==='Chart')&&<InlineVisual visual={visual}/>}
      {chart&&mode==='Table'&&<ScrollView horizontal>
        <View>
          <View style={styles.row}>{chart.plan.columns.map(column=><Text key={column} style={[styles.cell,styles.heading]}>{column}</Text>)}</View>
          {chart.plan.rows.map((row,i)=><View key={i} style={styles.row}>
            {chart.plan.columns.map(column=><Text key={column} selectable style={styles.cell}>{typeof row[column]==='object'?JSON.stringify(row[column]):String(row[column]??'')}</Text>)}
          </View>)}
        </View>
      </ScrollView>}
      {(!chart||mode==='Source')&&<>
        <Text style={styles.caption}>Source · {block.lang}</Text>
        <ScrollView horizontal><Text style={styles.code} selectable>{block.code}</Text></ScrollView>
      </>}
    </ScrollView>
  </>;
}

const useStyles=themed(c=>StyleSheet.create({
  axis:{flexDirection:'row',justifyContent:'space-between',flexWrap:'wrap'},
  rows:{gap:space.m},row:{flexDirection:'row',alignItems:'center',gap:space.s},
  label:{width:'25%',color:c.text,...type.subhead},track:{flex:1},
  bar:{height:18,borderRadius:4,backgroundColor:c.accent},
  value:{minWidth:32,maxWidth:'32%',textAlign:'right',color:c.strong,fontVariant:['tabular-nums'],...type.subhead},
  heading:{...type.headline,color:c.strong},text:{...type.subhead,color:c.text},
  flow:{gap:space.xs},node:{flexDirection:'row',gap:space.s,alignItems:'center',minHeight:30},
  nodeLabel:{flexShrink:1,...type.callout,color:c.text},arrow:{paddingLeft:2,paddingVertical:space.xs},
  branches:{flexDirection:'row',gap:space.m},branch:{flex:1,gap:space.xs},
  direction:{flexDirection:'row',alignItems:'center',gap:space.xs},caption:{...type.footnote,color:c.muted},
  tabs:{marginHorizontal:space.l,flexDirection:'row',borderRadius:touch,backgroundColor:c.surface},
  tab:{flex:1,minHeight:touch,alignItems:'center',justifyContent:'center',borderRadius:touch},selected:{backgroundColor:c.fill},
  detail:{padding:space.l,gap:space.l,paddingBottom:touch},cell:{width:128,paddingVertical:space.s,color:c.text,...type.subhead},
  code:{...type.codeBlock,color:c.text},
}));
