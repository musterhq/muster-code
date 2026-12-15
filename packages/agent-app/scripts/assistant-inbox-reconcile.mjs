/** Stop the watcher before reconciling. Reveal local row numbers, never message IDs or text. */
import {DatabaseSync} from 'node:sqlite';
import {statSync} from 'node:fs';

const [,,command,file,row]=process.argv;
if(!['--inspect','--retry','--acknowledge'].includes(command)||!file||!statSync(file,{throwIfNoEntry:false})?.isFile()){
  console.error('Usage: --inspect|--retry|--acknowledge /private/assistant/events.sqlite [row-number]');
  process.exitCode=2;
}else{
  const db=new DatabaseSync(file,{readOnly:command==='--inspect'});
  try{
    if(command==='--inspect'){
      const states=db.prepare('SELECT state,count(*) AS count FROM events GROUP BY state').all();
      const held=db.prepare("SELECT rowid AS row,created FROM events WHERE state='sending' ORDER BY rowid").all();
      console.log(JSON.stringify({states,held}));
    }else if(!/^[1-9][0-9]*$/.test(row??'')||!Number.isSafeInteger(Number(row))){
      console.error('Choose the local row number from --inspect.');
      process.exitCode=2;
    }else{
      const state=command==='--retry'?'pending':'acknowledged';
      const result=db.prepare(`UPDATE events SET state=?,body=CASE WHEN ?='acknowledged' THEN NULL ELSE body END
        WHERE rowid=? AND state='sending'`).run(state,state,Number(row));
      console.log(JSON.stringify({updated:Number(result.changes),state}));
      if(!result.changes)process.exitCode=1;
    }
  }finally{db.close();}
}
