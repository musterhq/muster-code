// A real process that reads the server's history from a durable cursor and kills itself between handling an entry and moving the cursor.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { HistoryCursor, syncHistory } from '../../src/worker/history.ts';
import { HttpTransport } from '../../src/worker/transport.ts';

const o = JSON.parse(process.argv[2]!) as { gateway: string; cursorFile: string; effectsFile: string; repeatsFile: string; killAfter?: number; limit?: number };
let n = 0;
const result = await syncHistory({ transport: new HttpTransport(o.gateway, process.env.MUSTER_WORKER_TOKEN!), cursor: new HistoryCursor(o.cursorFile), limit: o.limit ?? 3,
  handle: async entry => {
    // The effect is idempotent on the ordinal: a repeat after a crash is recorded as a repeat and does nothing.
    const done = existsSync(o.effectsFile) ? readFileSync(o.effectsFile, 'utf8').split('\n') : [];
    if (done.includes(entry.ordinal)) appendFileSync(o.repeatsFile, entry.ordinal + '\n'); else appendFileSync(o.effectsFile, entry.ordinal + '\n');
    if (o.killAfter !== undefined && ++n >= o.killAfter) process.kill(process.pid, 'SIGKILL');
  } });
process.stdout.write(JSON.stringify({ event: 'done', ...result }) + '\n');
