import {foldForLayout} from '../src/folding';

test('folding layout keeps normal windows on the phone path and exposes separating hinges',()=>{
  expect(foldForLayout({width:390,height:844,features:[]})).toBeUndefined();
  expect(foldForLayout({width:1350,height:1800,features:[{bounds:{left:675,top:0,right:677,bottom:1800},orientation:'vertical',state:'flat',separating:true,occluding:true}]})).toMatchObject({orientation:'vertical',separating:true});
});

import {paneGeometry} from '../src/adaptiveFrame';
// Spec: MUS-SPEC-23-1030B (docs/spec/clauses/23-mobile.md#mus-spec-23-1030b)
test('book and tabletop postures keep interactive content outside a separating fold',()=>{
  const frame={width:912,height:710,x:0,y:90};
  const book={bounds:{left:448,top:0,right:464,bottom:800},orientation:'vertical' as const,state:'half-opened' as const,separating:true,occluding:true};
  const panes=paneGeometry(frame,book);
  expect(panes.rail).toBe(440);
  expect(panes.rail+panes.gap).toBe(472);
  const table=paneGeometry(frame,{...book,orientation:'horizontal',bounds:{left:0,top:400,right:912,bottom:410}});
  expect(table.top).toBe(302);
  expect(table.top+table.gap+frame.y).toBe(418);
  expect(paneGeometry({...frame,width:320})).toEqual({rail:0,top:0,gap:0,inset:0});
});
