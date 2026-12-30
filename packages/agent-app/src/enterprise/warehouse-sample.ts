// A synthetic 24 × 16 metre warehouse. Both views use the same measured footprints.
import {readPlan} from './dxf.ts';
export function warehouse(){
 const parts:{points:[number,number][];height:number;label:string;layer:string}[]=[];
 const lines=['0','SECTION','2','HEADER','9','$INSUNITS','70','6','0','ENDSEC','0','SECTION','2','ENTITIES'];
 function rect(layer:string,label:string,x:number,y:number,w:number,d:number,height:number){
  const points:[number,number][]=[[x,y],[x+w,y],[x+w,y+d],[x,y+d]];
  parts.push({points,height,label,layer});
  lines.push('0','LWPOLYLINE','100','AcDbEntity','8',layer,'100','AcDbPolyline','90','4','70','1','39',String(height));
  for(const [a,b] of points)lines.push('10',String(a),'20',String(16-b));
 }
 function text(x:number,y:number,label:string){
  lines.push('0','TEXT','8','Labels','10',String(x),'20',String(16-y),'40','0.42','1',label);
 }
 rect('Structure','North wall',0,0,24,.18,3.6);
 rect('Structure','South curb',0,15.82,24,.18,.4);
 for(const x of [0,23.82])for(const y of [.18,10])rect('Structure','Side wall '+x+' '+y,x,y,.18,5.82,2.6);
 for(let n=0;n<5;n++){
  const x=5+n*3.15;
  for(const y of [1.4,9.65]){
   rect('Storage','Rack '+(n+1)+(y<5?'N':'S'),x,y,1.25,4.95,3.1);
   text(x+.21,y+2.6,(n+1)+(y<5?'N':'S'));
  }
 }
 for(let i=0;i<3;i++)for(let j=0;j<2;j++){
  rect('Receiving','Inbound '+(1+2*i+j),.8+j*1.42,1.5+i*1.45,1.24,1.2,1.25);
  rect('Dispatch','Outbound '+(1+2*i+j),20.2+j*1.42,10.1+i*1.45,1.24,1.2,.84);
 }
 rect('Office','Site office',.85,11.4,3,3.4,2.9);
 rect('Dispatch','Packing station',20.1,2.7,2.9,1.6,1);
 text(.66,6.5,'RECEIVING');text(20.1,9.3,'DISPATCH');text(1.4,13.3,'OFFICE');text(20.45,3.65,'PACKING');
 text(8.35,8.1,'MAIN AISLE   /   3.30 m');text(9,.95,'PUNE   /   24 x 16 m');
 for(const y of [6.55,9.45])lines.push('0','LINE','8','Route','10','.6','20',String(16-y),'11','23.4','21',String(16-y));
 lines.push('0','ENDSEC','0','EOF','');
 const source=lines.join('\n');
 return {name:'Pune warehouse.dxf',source,plan:readPlan(source),parts};
}
