/** The packaged app can only bundle what its bundler watches (metro.config.js): this package and the desktop app's shared folder. Jest and tsc accept any path,
 *  so an import from elsewhere passes both and only fails when the app itself is built. */
import {readdirSync,readFileSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';

const root=resolve(__dirname,'..'),shared=resolve(root,'../agent-app/src/shared');
const files=(dir:string):string[]=>readdirSync(dir,{withFileTypes:true}).flatMap(e=>e.isDirectory()?files(join(dir,e.name)):/\.tsx?$/.test(e.name)?[join(dir,e.name)]:[]);

// Spec: MUS-SPEC-13-1311L (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311l)
test('the phone app imports nothing its bundler cannot reach',()=>{
 const outside:string[]=[];let seen=0;
 for(const file of ['src','app'].flatMap(d=>files(join(root,d))))for(const m of readFileSync(file,'utf8').matchAll(/(?:from|import|require\()\s*['"](\.[^'"]+)['"]/g)){
  const target=resolve(file,'..',m[1]!);seen++;
  if(relative(root,target).startsWith('..')&&relative(shared,target).startsWith('..'))outside.push(`${relative(root,file)} -> ${m[1]}`);
 }
 expect(seen).toBeGreaterThan(100);
 expect(outside).toEqual([]);
});
