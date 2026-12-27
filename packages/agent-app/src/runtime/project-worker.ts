import {createHash} from 'node:crypto';
import type {DatabaseSync} from 'node:sqlite';

/* Retry constants and retryBackoffMs from mini-router/src/state.ts.
    MIT License

    Copyright (c) Microsoft Corporation.

    Permission is hereby granted, free of charge, to any person obtaining a copy
    of this software and associated documentation files (the "Software"), to deal
    in the Software without restriction, including without limitation the rights
    to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
    copies of the Software, and to permit persons to whom the Software is
    furnished to do so, subject to the following conditions:

    The above copyright notice and this permission notice shall be included in all
    copies or substantial portions of the Software.

    THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
    IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
    FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
    AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
    LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
    OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
    SOFTWARE
*/
const RETRY_BACKOFF_MS: readonly number[] = [
  1_000,
  5_000,
  30_000,
  120_000,
];
const MAX_ATTEMPTS = 5;

function retryBackoffMs(attempts: number): number {
  const index = Math.min(Math.max(Math.floor(attempts), 1), RETRY_BACKOFF_MS.length) - 1;
  return RETRY_BACKOFF_MS[index]!;
}

export function retryDelay(error:unknown, attempts:number) {
  // Only local contention, never timeouts, model failures or an unknown transport outcome.
  const e=error as {code?:string;errcode?:number}|null;
  const busy=e?.code==='EAGAIN'||e?.code==='SQLITE_BUSY'||(e?.code==='ERR_SQLITE_ERROR'&&e.errcode===5);
  return busy && attempts<MAX_ATTEMPTS ? retryBackoffMs(attempts) : null;
}

export function workerRequest(project:string,task:string,revision:number) {
  return 'worker-'+createHash('sha256').update(JSON.stringify([project,task,revision])).digest('hex');
}

// chat.send awaits model discovery and filesystem checks. Fence only these pending
// requests inside recordSend's transaction, after those awaits and before any model work.
export function deliveryFence(db:DatabaseSync) {
  const guards=new Map<string,()=>void>();
  db.function('project_worker_allowed',request=>{
    const check=guards.get(String(request));
    if(!check)return 1;
    check();
    return 1;
  });
  db.exec(`CREATE TEMP TRIGGER IF NOT EXISTS project_worker_guard BEFORE INSERT ON receipts
    WHEN NEW.request_id GLOB 'worker-*' AND project_worker_allowed(NEW.request_id)=0
    BEGIN SELECT RAISE(ABORT,'Worker start cancelled'); END`);
  return guards;
}
