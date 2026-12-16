import {execFileSync} from 'node:child_process';
import {existsSync,readdirSync} from 'node:fs';
import {join,resolve} from 'node:path';

const output=resolve(process.argv[2]??'packages/mobile/android/app/build/outputs/apk/release');
const files=readdirSync(output).filter(name=>name.endsWith('.apk')).map(name=>join(output,name));
if(files.length!==1)throw new Error('Expected exactly one release APK.');
const [apk]=files;
if(!apk||!existsSync(apk))throw new Error(`No release APK found in ${output}`);
const listing=execFileSync('unzip',['-Z1',apk],{encoding:'utf8'});
const abis=new Set([...listing.matchAll(/^lib\/([^/]+)\/[^/]+\.so$/gm)].map(match=>match[1]));
if(abis.size!==1||!abis.has('arm64-v8a'))throw new Error('Expected only arm64-v8a native libraries.');
const apksigner=process.env.ANDROID_HOME?join(process.env.ANDROID_HOME,'build-tools'):null;
const candidates=apksigner?readdirSync(apksigner).sort().reverse().map(version=>join(apksigner,version,'apksigner')).filter(existsSync):[];
if(!candidates.length)throw new Error('Android build-tools apksigner was not found.');
const verification=execFileSync(candidates[0],['verify','--print-certs',apk],{encoding:'utf8',stdio:['ignore','pipe','pipe']});
if(!/Signer #1 certificate DN:/.test(verification))throw new Error('APK signature verification did not report a signer.');
console.log(JSON.stringify({apk,architecture:'arm64-v8a',signed:true}));
