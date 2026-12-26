/** Android draws the app edge to edge, so the keyboard covers the bottom of a screen unless the screen makes room (#1098). */
import {readdirSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {overlap} from '../src/components/KeyboardFit';

const sources = (dir: string): string[] => readdirSync(dir, {withFileTypes: true}).flatMap(e =>
  e.isDirectory() ? sources(join(dir, e.name)) : /\.tsx$/.test(e.name) ? [join(dir, e.name)] : []);

// Spec: MUS-SPEC-13-1311M (docs/spec/clauses/13-muster-server.md#mus-spec-13-1311m)
test('a screen gives up exactly the part the keyboard covers, and every screen uses the one wrapper that does it', () => {
  // The workspace screen on a 2400 px phone: it starts under a 279 px header and reaches the bottom; the keyboard is 883 px.
  expect(overlap(279, 2121, 883, 2400)).toBe(883);
  // A sheet that ends above the bottom gives up less, one above the keyboard gives up nothing, and a closed keyboard asks for nothing.
  expect(overlap(279, 1800, 883, 2400)).toBe(562);
  expect(overlap(0, 1200, 883, 2400)).toBe(0);
  expect(overlap(279, 2121, 0, 2400)).toBe(0);
  // React Native's own wrapper does nothing on Android here, so a screen that uses it directly is covered again.
  const own = sources(join(__dirname, '../src')).filter(f => /KeyboardAvoidingView/.test(readFileSync(f, 'utf8'))).map(f => f.split('/').at(-1));
  expect(own).toEqual(['KeyboardFit.tsx']);
});
