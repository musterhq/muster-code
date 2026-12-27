// A local Frappe export worker. Only the already permission-filtered snapshot arrives on stdin.
const pptxgen = require('pptxgenjs');
const fs = require('node:fs');
const data = JSON.parse(fs.readFileSync(0,'utf8'));
const ppt = new pptxgen();
ppt.layout='LAYOUT_WIDE';
const ink='10283F',teal='00796D',slate='536879',paper='FFFFFF',mint='7AEBCC';
const font='Arial';
ppt.author=data.company||'Muster';
ppt.company=data.company||'';
ppt.subject='Working draft';
ppt.title=data.title;
ppt.theme={headFontFace:font,bodyFontFace:font,lang:'en-US'};
const clean=s=>String(s??'').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g,'').trim();
const money=v=>new Intl.NumberFormat('en-US',{minimumFractionDigits:2,maximumFractionDigits:4}).format(Number(v));
const date=s=>/^\d{4}-\d{2}-\d{2}/.test(s||'')?new Date(s.slice(0,10)+'T12:00:00Z').toLocaleDateString('en-GB',{timeZone:'UTC',day:'numeric',month:'long',year:'numeric'}):'';
const add=(s,name,v,x,y,w,h,size,more={})=>s.addText(clean(v),{objectName:name,x,y,w,h,fontFace:font,fontSize:size,color:ink,margin:0,align:'left',valign:'middle',paraSpaceAfter:0,fit:'shrink',...more});
const label=(s,v,x,y,w)=>add(s,'Label',v,x,y,w,.36,14,{color:teal,bold:true});
const source=clean(data.order||data.source_id||data.title);
const company=clean(data.company);
ppt.defineSlideMaster({title:'REPORT',background:{color:paper},objects:[
 {text:{text:company,options:{x:.75,y:6.95,w:4.55,h:.25,fontFace:font,fontSize:11,color:slate,bold:true,margin:0}}},
 {text:{text:'DRAFT     '+source,options:{x:5.4,y:6.95,w:6.4,h:.25,align:'right',fontFace:font,fontSize:11,color:slate,margin:0,fit:'shrink'}}}
],slideNumber:{x:12.12,y:6.94,w:.4,h:.25,fontFace:font,fontSize:11,color:teal,margin:0}});
function page(title,subtitle) {
  const s=ppt.addSlide('REPORT');
  add(s,'Title',title,.75,.54,11.8,.66,34,{bold:true});
  if(subtitle)add(s,'Subtitle',subtitle,.77,1.34,11.8,.48,18,{color:slate});
  return s;
}
const cover=ppt.addSlide();cover.background={color:ink};
add(cover,'Organisation',company,.84,.72,11.6,.4,18,{color:paper,bold:true});
add(cover,'Status','DRAFT',10.14,.72,2.34,.4,15,{color:mint,align:'right',bold:true});
const heading=data.kind==='slides'?data.title:({order:'Purchase order review',site:'Site materials schedule',handover:'Delivery handover'})[data.kind];
add(cover,'Title',heading,.8,2.37,11.8,1.75,54,{bold:true,color:paper});
if(data.kind!=='slides')add(cover,'Reference',source,.86,4.31,11.55,.66,27,{color:mint});
const dateline=[data.project,date(data.transaction_date)].filter(Boolean).join('     ');
add(cover,'Date',dateline,.86,6.35,11.55,.4,17,{color:'DFE8EC',italic:true});
function chunks(text,limit){
  const result=[];let rest=clean(text);
  while(rest){let end=Math.min(rest.length,limit);
    if(end<rest.length){const split=rest.lastIndexOf(' ',end);if(split>end*.6)end=split;}
    result.push(rest.slice(0,end));rest=rest.slice(end).trim();}
  return result.length?result:[''];
}
if(data.kind==='slides'){
 for(const card of data.slides){
   for(const body of chunks(card.body,470)){
    const s=page(card.title,'');
    add(s,'Body',body,.76,1.75,11.4,4.57,body.length<200?28:21,{valign:'top',lineSpacingMultiple:1.12});
   }
 }
}else{
 const priced=data.kind==='order';
 const d=page(priced?'Order value and supplier':'Delivery details','Source record '+source);
 const dates=priced?[]:data.values.map(v=>v[3]).filter(v=>/^\d{4}-\d{2}-\d{2}/.test(v)).sort();
 const measure=priced?data.currency+' '+money(data.grand_total):(dates.length?date(dates[0]):String(data.values.length));
 label(d,priced?'Order total':dates.length?'First scheduled delivery':'Line items',.78,2.25,6.22);
 add(d,'Measure',measure,.74,2.75,6.1,1,38,{bold:true});
 const subtotal=priced?data.values.reduce((n,v)=>n+Number(v[4]),0):0;
 const adjusted=priced?Number(data.grand_total)-subtotal:0;
 const note=priced&&Math.abs(adjusted)>.0001?'Items total '+data.currency+' '+money(subtotal)+'. Other charges and adjustments account for '+data.currency+' '+money(adjusted)+'.':
   (priced?'The item amounts add up to the order total.':'The schedule describes planned deliveries. Check actual quantities against a signed receipt.');
 add(d,'Measure explanation',note,.78,4,5.75,1.65,18,{color:slate,valign:'top'});
 const right=[['Supplier',data.supplier],['Order date',date(data.transaction_date)],['Order status',data.order_status]];
 for(const [i,[key,value]] of right.entries()){label(d,key,7.48,2.18+i*1.35,4.9);add(d,key+' value',value||'Not recorded',7.48,2.58+i*1.35,4.94,.76,22,{bold:true});}
 if(priced && data.values.length>2 && data.values.length<=12 && subtotal>0 && data.values.every(r=>Number(r[4])>=0)){
    const ordered=[...data.values].sort((a,b)=>Number(b[4])-Number(a[4]));
    const top=ordered[0], share=Number(top[4])*100/subtotal;
    const count=ordered.length>6?5:ordered.length;
    const focus=ordered.slice(0,count);
    if(count<ordered.length)focus.push(['Other items','','','',ordered.slice(count).reduce((a,b)=>a+Number(b[4]),0)]);
    const chart=page('Which items drive the cost?', 'Item amounts in '+data.currency+' before other charges');
    const points=focus.slice().reverse();
    chart.addChart(ppt.ChartType.bar,[{name:'Item amount ('+data.currency+')',labels:points.map(r=>r[0]),values:points.map(r=>Number(r[4]))}],{
      x:.68,y:2.03,w:7.85,h:4.05,barDir:'bar',barGrouping:'clustered',showTitle:false,showLegend:false,
      catAxisLabelFontFace:font,catAxisLabelFontSize:13,catAxisLabelColor:ink,catAxisLineShow:false,
      valAxisHidden:true,valAxisMaxVal:Number(top[4])*1.38,showValue:true,dataLabelPosition:'outEnd',
      dataLabelFormatCode:'#,##0.00',dataLabelColor:ink,dataLabelFormatBold:true,dataLabelFormatFontFace:font,
      dataLabelFormatFontSize:13,chartColors:points.map((r,i)=>i===points.length-1?teal:'B3D3D2'),
      showCatName:false,showBorder:false,valGridLine:{style:'none'},catAxisMajorTickMark:'none',
      showCatAxisTitle:false,showValAxisTitle:false,catAxisLabelPos:'low'
    });
    add(chart,'Largest line',share.toFixed(1)+'%',8.98,2.6,3.6,.83,44,{color:teal,bold:true});
    add(chart,'Finding','of the item subtotal comes from '+clean(top[0])+'.',9.03,3.64,3.34,1.56,20,{valign:'top'});
    add(chart,'Source','Source  '+source+'     Based on the item subtotal of '+data.currency+' '+money(subtotal),.78,6.38,11.5,.3,11,{color:slate,italic:true});
 }
 const cols=priced?['Item','Qty','Unit','Rate','Amount']:data.columns;
 const width=priced?[4.62,1.16,1.28,2.25,2.49]:[4.25,1.15,1.36,2.35,2.69];
 const pages=[];let rows=[],units=0;
 for(const row of data.values){
    const cells=row.map((v,i)=>priced&&i>=3?money(v):(!priced&&i===3?date(v)||'—':v||'—'));
    const lines=cells.map((v,i)=>chunks(v,Math.floor(width[i]*6.4)));
    const count=Math.max(...lines.map(part=>part.length));
    for(let offset=0;offset<count;offset+=2){
      const weight=Math.min(2,count-offset);
      if(units+weight>6){pages.push(rows);rows=[];units=0;}
      rows.push(lines.map((part,i)=>part.slice(offset,offset+2).join('\n')||''));
      units+=weight;
    }
 }
 if(rows.length)pages.push(rows);
 if(pages.length>90)throw Error('Use the workbook for this many lines.');
 for(const [j,lines] of pages.entries()){
   const s=page((priced?'Purchase order items':'Delivery schedule')+(pages.length>1?'  ('+(j+1)+' of '+pages.length+')':''),
     priced?'Rates and amounts in '+data.currency:[data.supplier,data.project].filter(Boolean).join('     '));
   const grid=[cols,...lines].map((line,idx)=>line.map((v,i)=>({text:String(v),options:{align:i===1||(priced&&i>2)?'right':'left',fill:idx?(idx%2?'F0F5F5':paper):ink,color:idx?ink:paper,bold:idx===0,fontSize:idx?16:15}})));
   s.addTable(grid,{objectName:'Source items',x:.76,y:2.07,w:11.8,colW:width,fontFace:font,fontSize:16,margin:[.11,.13,.11,.13],rowH:.57,autoPage:false,align:'left',valign:'middle',border:{type:'none'},paraSpaceAfter:0});
   add(s,'Source','Source  '+source+'     Updated '+String(data.updated).slice(0,16),.78,6.38,11.5,.3,11,{color:slate,italic:true});
 }
 const final=page('Checks before sign-off',priced?'Review the commercial terms before approving the order.':'Use the signed delivery record to confirm what arrived.');
 const checks=priced?[['Quantities','Check each quantity and unit against the approved request.'],['Rates','Compare the rates and any additional charges with the accepted quotation.'],['Approval','Confirm the budget owner and open the latest order in ERPNext before signing.']]:[['Delivery','Match the supplier and order number to the delivery slip.'],['Inspection','Count each item in the listed unit. Record damage and any shortfall.'],['Receipt','Record the inspector and date. Attach the signed slip to the receipt.']];
 for(const [i,[a,b]] of checks.entries()){
    add(final,'Check '+i,a,.78,2.3+i*1.37,3.05,.76,22,{color:teal,bold:true});
    add(final,'Instruction '+i,b,4,2.3+i*1.37,8.18,.86,20);
 }
}
ppt.write({outputType:'nodebuffer',compression:true}).then(buffer=>process.stdout.write(buffer)).catch(()=>process.exit(1));
