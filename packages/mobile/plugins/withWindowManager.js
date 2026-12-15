const {withAppBuildGradle,withMainApplication,withDangerousMod}=require('expo/config-plugins');
const fs=require('node:fs'),path=require('node:path');

module.exports=function withWindowManager(config){
  config=withAppBuildGradle(config,c=>{
    if(!c.modResults.contents.includes('androidx.window:window:')){
      c.modResults.contents+='\ndependencies { implementation "androidx.window:window:1.3.0" }\n';
    }
    return c;
  });
  config=withDangerousMod(config,['android',async c=>{
    const dir=path.join(c.modRequest.platformProjectRoot,'app','src','main','java','dev','muster','mobile');
    fs.mkdirSync(dir,{recursive:true});
    fs.copyFileSync(path.join(__dirname,'MusterWindowManager.kt'),path.join(dir,'MusterWindowManager.kt'));
    return c;
  }]);
  return withMainApplication(config,c=>{
    const source=c.modResults.contents;
    if(source.includes('MusterWindowManagerPackage()'))return c;
    const updated=source.replace(/PackageList\(this\)\.packages\.apply\s*\{/, '$&\n            add(MusterWindowManagerPackage())');
    if(updated===source)throw Error('Cannot register the folding module in this version of MainApplication.');
    c.modResults.contents=updated;
    return c;
  });
};
