/**
 * #911 step 2: the macOS side of copying Chrome sign-ins. Chrome encrypts its cookies with a key kept in the login
 * Keychain as "Chrome Safe Storage". Reading it makes macOS ask the person, once, whether to allow it. This is that one
 * read; the password goes back to the caller in memory and is never written down or logged.
 */
import {execFile} from 'node:child_process';
import {homedir} from 'node:os';
import {join} from 'node:path';
import {ChromeAccessError} from './chrome-signins.ts';

const SECURITY = '/usr/bin/security';
/** The person may take a while to answer the Keychain prompt. */
const PROMPT_TIMEOUT_MS = 120_000;

/** Chrome's user data folder on macOS, or undefined on any other system. */
export function chromeRoot(platform: NodeJS.Platform = process.platform, home: string = homedir()): string | undefined {
  return platform === 'darwin' ? join(home, 'Library', 'Application Support', 'Google', 'Chrome') : undefined;
}

type Run = (file: string, args: string[], options: {timeout: number; maxBuffer: number}, done: (error: (Error & {code?: number | string; killed?: boolean}) | null, stdout: string) => void) => void;

/** Ask the Keychain for Chrome's key. `run` is the process runner, replaced in tests. */
export function chromeKeychainPassword(run: Run = execFile as unknown as Run): Promise<string> {
  return new Promise((resolve, reject) => {
    run(SECURITY, ['find-generic-password', '-w', '-s', 'Chrome Safe Storage', '-a', 'Chrome'], {timeout: PROMPT_TIMEOUT_MS, maxBuffer: 4096}, (error, stdout) => {
      if (!error) { const password = String(stdout).replace(/\r?\n$/, ''); return password ? resolve(password) : reject(new ChromeAccessError('Chrome has no sign-in key saved in the macOS Keychain.', 'missing')); }
      // 44: the item does not exist (Chrome was never used here). Anything else is a refusal, a timeout or a locked Keychain.
      if (error.code === 44) return reject(new ChromeAccessError('Chrome has no sign-in key saved in the macOS Keychain.', 'missing'));
      reject(new ChromeAccessError(error.killed ? 'macOS was not answered in time. Try again and choose Allow when it asks.' : 'macOS did not allow Muster to read Chrome’s sign-in key. Try again and choose Allow when it asks.', 'denied'));
    });
  });
}
