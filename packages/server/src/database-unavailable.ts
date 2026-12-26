// A request that failed because PostgreSQL could not be reached (stopped, restarting, out of connections, a dropped socket) is a temporary
// condition: the client should see a 503 it can retry, not a 400 that reads as "your request was wrong", and the message must not carry the
// database's socket path or host. Found by the simulated soak (13-1287): a decision sent while PostgreSQL restarted came back as
// `400 connect ENOENT /tmp/.../.s.PGSQL.5432`, which a client takes for a refusal and does not retry.

const CODES = new Set(['ECONNREFUSED', 'ECONNRESET', 'EPIPE', 'ETIMEDOUT', 'EHOSTUNREACH', 'ENETUNREACH', 'ENOTFOUND', 'EAI_AGAIN']);
const SQLSTATES = new Set(['57P01', '57P02', '57P03', '53300', '53400', '08000', '08001', '08003', '08004', '08006', '08007', '08P01']);
const MESSAGES = /connection terminated|timeout exceeded when trying to connect|client has encountered a connection error|the database system is (starting up|shutting down|in recovery mode)|terminating connection due to administrator command|connection refused|cannot use a pool after calling end/i;

export const DATABASE_UNAVAILABLE_MESSAGE = 'The database is not reachable right now. Try again in a moment.';

export function isDatabaseUnavailable(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; syscall?: unknown; message?: unknown; cause?: unknown };
  const code = typeof e.code === 'string' ? e.code : '';
  // ENOENT is only a database problem when it is a socket connect (the Unix-socket path of a stopped server), never a missing file.
  if (CODES.has(code) || (code === 'ENOENT' && e.syscall === 'connect') || SQLSTATES.has(code)) return true;
  if (typeof e.message === 'string' && /^connect ENOENT .*\.s\.PGSQL\.\d+$/.test(e.message)) return true;
  if (typeof e.message === 'string' && MESSAGES.test(e.message)) return true;
  return e.cause !== undefined && e.cause !== error ? isDatabaseUnavailable(e.cause) : false;
}
