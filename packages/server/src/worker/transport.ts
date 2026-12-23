/** The worker's only connection to the server: POST /worker/v1/rpc with a bearer token. Errors never carry the token or headers. */
export class WorkerApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); this.name = 'WorkerApiError'; }
}
/** The server could not be reached or did not answer: the request may or may not have been committed. */
export class WorkerNetworkError extends Error { constructor(message: string) { super(message); this.name = 'WorkerNetworkError'; } }

export interface CallOptions {
  /** Called once the response headers arrive: the server has finished (and committed) the request but the worker has not read the body. */
  afterHeaders?: () => void | Promise<void>;
  signal?: AbortSignal;
}
/** One file for the ticket a lease is running. `bytes` is null for a file too large to send (the server records that it was not kept). */
export interface OutputUpload { projectId: string; taskId: string; revision: number; leaseId: string; requestId: string; name: string; sha256: string; size: number; tooLarge?: boolean }
export interface Transport {
  call(command: string, input: object, options?: CallOptions): Promise<any>;
  /** Optional: a transport that cannot send files simply never attaches any. */
  upload?(meta: OutputUpload, bytes: Buffer | null, options?: CallOptions): Promise<any>;
}

export class HttpTransport implements Transport {
  readonly #token: string;
  /** `sandbox` is how this worker confines commands (macos, bwrap, off, unavailable); it goes with every request so the server's readiness page can show it. */
  constructor(private readonly baseUrl: string, token: string, private readonly timeoutMs = 15_000, private readonly sandbox?: string) {
    if (!/^mw_[A-Za-z0-9_-]{20,100}$/.test(token)) throw new Error('That is not a worker credential.');
    this.#token = token;
  }
  call(command: string, input: object, options: CallOptions = {}) { return this.#send('/worker/v1/rpc', 'application/json', JSON.stringify({ command, input }), options); }
  upload(meta: OutputUpload, bytes: Buffer | null, options: CallOptions = {}) {
    const query = new URLSearchParams({ projectId: meta.projectId, taskId: meta.taskId, revision: String(meta.revision), leaseId: meta.leaseId, requestId: meta.requestId, name: meta.name, sha256: meta.sha256,
      ...(meta.tooLarge ? { tooLarge: '1', size: String(meta.size) } : {}) });
    return this.#send(`/worker/v1/output?${query}`, 'application/octet-stream', bytes && !meta.tooLarge ? new Blob([new Uint8Array(bytes)]) : '', { ...options }, 120_000);
  }
  async #send(path: string, contentType: string, payload: BodyInit, options: CallOptions, timeoutMs = this.timeoutMs) {
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl.replace(/\/+$/, '')}${path}`, { method: 'POST', signal,
        headers: { authorization: `Bearer ${this.#token}`, 'content-type': contentType, ...(this.sandbox ? { 'x-muster-worker-sandbox': this.sandbox } : {}) }, body: payload });
      await options.afterHeaders?.();
    } catch (error) {
      if (options.signal?.aborted) throw error;
      throw new WorkerNetworkError(`Cannot reach the server (${(error as { cause?: { code?: string } }).cause?.code ?? (error as Error).name}).`);
    }
    let body: { ok?: boolean; value?: unknown; error?: string; code?: string };
    try { body = await response.json() as typeof body; } catch { throw new WorkerNetworkError('The server sent an unreadable answer.'); }
    if (response.status >= 500 || response.status === 429) throw new WorkerNetworkError(`The server failed (${response.status}).`);
    if (!response.ok || !body.ok) throw new WorkerApiError(String(body.error ?? 'Request refused.').slice(0, 300), response.status, String(body.code ?? 'error'));
    return body.value;
  }
}
