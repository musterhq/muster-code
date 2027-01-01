#!/usr/bin/env node
/**
 * Copyleft licence check (decision F09b): Muster ships MIT-compatible code only, so no AGPL, GPL, LGPL, SSPL, EUPL or OSL
 * package may be bundled. This walks the production dependencies of the shipped packages, read from their npm lockfiles
 * (lockfile v2/v3 records each resolved package's `license` and whether it is dev-only), so no install is needed.
 *
 *   node scripts/check-licences.mjs            # exit 0 when clean, 1 when a copyleft package is not allowlisted
 *
 * Rules:
 * - A package whose licence expression can be satisfied without a copyleft licence passes: "(MIT OR GPL-3.0)" is fine.
 * - "A AND B" needs every part to be acceptable. "X WITH <exception>" is still flagged: an exception is reviewed by hand
 *   and recorded in scripts/licence-allowlist.txt.
 * - A missing or unparseable licence ("SEE LICENSE IN ...", none at all) is a warning, not a failure.
 * - Weak, file-level copyleft (MPL, EPL, CDDL) with no other option is a warning: allowed, but worth knowing about.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
/** The packages Muster ships: the desktop app and Muster Server. */
export const SHIPPED_LOCKFILES = ['packages/agent-app/package-lock.json', 'packages/server/package-lock.json'];
export const ALLOWLIST_FILE = 'scripts/licence-allowlist.txt';

const COPYLEFT = /^(AGPL|GPL|LGPL|SSPL|EUPL|OSL)(-|$)/i;
const WEAK_COPYLEFT = /^(MPL|EPL|CDDL|CPL)(-|$)/i;

/** Splits an SPDX expression into tokens. "MIT/X11" style slashes are read as OR, as npm's old fields meant. */
function tokenize(text) {
  return text.replace(/[()]/g, m => ` ${m} `).replace(/\s*\/\s*(?=[A-Za-z])/g, ' OR ').trim().split(/\s+/).filter(Boolean);
}

/** Parses an SPDX licence expression into a tree: {id, exception?} | {op: 'AND'|'OR', args}. Throws when it cannot. */
export function parseLicence(text) {
  const tokens = tokenize(text);
  let at = 0;
  const peek = () => tokens[at]?.toUpperCase();
  const primary = () => {
    const token = tokens[at++];
    if (token === undefined) throw new Error('unexpected end');
    if (token === '(') { const inner = or(); if (tokens[at++] !== ')') throw new Error('missing )'); return inner; }
    if (token === ')' || ['AND', 'OR', 'WITH'].includes(token.toUpperCase())) throw new Error(`unexpected ${token}`);
    if (peek() === 'WITH') { at++; const exception = tokens[at++]; if (!exception) throw new Error('missing exception'); return { id: token, exception }; }
    return { id: token };
  };
  const chain = (op, next) => () => {
    const args = [next()];
    while (peek() === op) { at++; args.push(next()); }
    return args.length === 1 ? args[0] : { op, args };
  };
  const and = chain('AND', primary), or = chain('OR', and);
  const tree = or();
  if (at !== tokens.length) throw new Error(`unexpected ${tokens[at]}`);
  return tree;
}

/** The cheapest reading of a tree: 'ok', 'weak' (only weak copyleft available) or 'copyleft' (every option is copyleft). */
function grade(tree) {
  const rank = { ok: 0, weak: 1, copyleft: 2 };
  if (tree.id) return COPYLEFT.test(tree.id) ? 'copyleft' : WEAK_COPYLEFT.test(tree.id) ? 'weak' : 'ok';
  const grades = tree.args.map(grade).sort((a, b) => rank[a] - rank[b]);
  return tree.op === 'OR' ? grades[0] : grades.at(-1);
}

/** Normalises a lockfile `license` field (string, legacy {type} object, or array of either) into an expression or null. */
export function licenceText(field) {
  if (typeof field === 'string') return field.trim() || null;
  if (Array.isArray(field)) { const parts = field.map(licenceText).filter(Boolean); return parts.length ? parts.map(p => `(${p})`).join(' OR ') : null; }
  if (field && typeof field === 'object' && typeof field.type === 'string') return field.type.trim() || null;
  return null;
}

/** 'ok' | 'weak' | 'copyleft' | 'unknown' for one licence field. */
export function classify(field) {
  const text = licenceText(field);
  if (!text || /^SEE LICEN[CS]E IN\b/i.test(text) || /^UNLICENSED$/i.test(text)) return 'unknown';
  try { return grade(parseLicence(text)); } catch { return 'unknown'; }
}

/** Reads `name[@version] reason` lines; a line starting with '#' is a comment. An entry without a reason is an error. */
export function parseAllowlist(text) {
  const entries = [], errors = [];
  text.split('\n').forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const [spec, ...reason] = line.split(/\s+/);
    const at = spec.lastIndexOf('@');
    const [name, version] = at > 0 ? [spec.slice(0, at), spec.slice(at + 1)] : [spec, undefined];
    if (!reason.length) errors.push(`${ALLOWLIST_FILE}:${index + 1}: "${spec}" needs a reason after the package name.`);
    else entries.push({ name, version, reason: reason.join(' '), line: index + 1 });
  });
  return { entries, errors };
}

/** Production packages of one lockfile: everything not marked dev-only (optional and devOptional packages do ship). */
export function productionPackages(lock) {
  if (!lock || typeof lock.packages !== 'object') throw new Error('not an npm lockfile v2 or v3 (no "packages" map)');
  const rows = [];
  for (const [path, meta] of Object.entries(lock.packages)) {
    if (!path || meta.dev || meta.link) continue;
    const name = meta.name ?? path.slice(path.lastIndexOf('node_modules/') + 'node_modules/'.length);
    rows.push({ name, version: meta.version ?? '?', path, license: meta.license });
  }
  return rows;
}

/** Checks parsed lockfiles against an allowlist. Pure: returns what to print and whether it failed. */
export function checkLicences(lockfiles, allowlistText = '') {
  const { entries, errors } = parseAllowlist(allowlistText);
  const used = new Set(), failures = [...errors], warnings = [], counts = { packages: 0, ok: 0, weak: 0, unknown: 0, copyleft: 0, allowed: 0 };
  const seen = new Set();
  for (const { file, lock } of lockfiles) {
    for (const row of productionPackages(lock)) {
      counts.packages++;
      const verdict = classify(row.license), where = `${row.name}@${row.version} (${file}: ${row.path})`, text = licenceText(row.license);
      if (verdict === 'copyleft') {
        const entry = entries.find(e => e.name === row.name && (!e.version || e.version === row.version));
        if (entry) { used.add(entry); counts.allowed++; continue; }
        counts.copyleft++;
        failures.push(`${where} is licensed "${text}", which is copyleft. Replace it, or add it to ${ALLOWLIST_FILE} with the reason it is acceptable.`);
        continue;
      }
      counts[verdict]++;
      const key = `${row.name}@${row.version}:${verdict}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (verdict === 'unknown') warnings.push(`${where} has ${text ? `an unrecognised licence "${text}"` : 'no licence field'}; check it by hand.`);
      if (verdict === 'weak') warnings.push(`${where} is licensed "${text}" (weak, file-level copyleft): allowed, but its own files stay under that licence.`);
    }
  }
  for (const entry of entries) if (!used.has(entry)) warnings.push(`${ALLOWLIST_FILE}:${entry.line}: ${entry.name}${entry.version ? `@${entry.version}` : ''} matched no copyleft package; remove it if it is no longer needed.`);
  return { ok: failures.length === 0, failures, warnings, counts };
}

function main() {
  const lockfiles = SHIPPED_LOCKFILES.map(file => ({ file, lock: JSON.parse(readFileSync(join(ROOT, file), 'utf8')) }));
  let allowlist = '';
  try { allowlist = readFileSync(join(ROOT, ALLOWLIST_FILE), 'utf8'); } catch { /* no exceptions recorded */ }
  const result = checkLicences(lockfiles, allowlist);
  for (const warning of result.warnings) console.log(`warning: ${warning}`);
  for (const failure of result.failures) console.log(`error: ${failure}`);
  const c = result.counts;
  console.log(`check-licences: ${c.packages} production packages in ${lockfiles.map(l => relative(ROOT, join(ROOT, l.file))).join(', ')}: ${c.ok} permissive, ${c.weak} weak copyleft, ${c.unknown} unknown, ${c.allowed} allowlisted, ${c.copyleft} copyleft.`);
  console.log(result.ok ? 'check-licences: OK' : `check-licences: FAILED (${result.failures.length} problem${result.failures.length === 1 ? '' : 's'})`);
  process.exitCode = result.ok ? 0 : 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
