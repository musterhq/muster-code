// #1265 D32: a failed LibreOffice conversion keeps what soffice wrote to stderr, and the viewer shows it under the
// error instead of a sentence about the workspace.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {promises as fs} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runSoffice, sofficeExitMessage} from '../src/runtime/document-preview.ts';
import {fileErrorText} from '../src/renderer/components/filePresentation.ts';

test('sofficeExitMessage puts the stderr tail on the lines after the exit code', () => {
  assert.equal(sofficeExitMessage(1, ''), 'LibreOffice exited with code 1.');
  assert.equal(sofficeExitMessage(1, '\nError: source file could not be loaded\n'), 'LibreOffice exited with code 1.\nError: source file could not be loaded');
  const many = Array.from({length: 10}, (_, i) => `line ${i}`).join('\n');
  assert.equal(sofficeExitMessage(77, many).split('\n').length, 7, 'the exit line and the last six stderr lines');
});

test('runSoffice rejects with the stderr soffice wrote', {skip: process.platform === 'win32' || process.platform === 'darwin'}, async () => {
  const dir = await fs.mkdtemp(join(tmpdir(), 'soffice-stderr-'));
  const fake = join(dir, 'soffice');
  await fs.writeFile(fake, '#!/bin/sh\necho "Error: source file could not be loaded" >&2\nexit 1\n', {mode: 0o755});
  try {
    await assert.rejects(runSoffice(fake, ['--headless'], 10_000), {message: 'LibreOffice exited with code 1.\nError: source file could not be loaded'});
  } finally { await fs.rm(dir, {recursive: true, force: true}); }
});

test('fileErrorText shows stderr under a conversion failure and keeps the workspace sentence for read errors', () => {
  const wrapped = new Error("files.read: Error invoking remote method 'muster:invoke': Error: LibreOffice exited with code 1.\nError: source file could not be loaded");
  assert.deepEqual(fileErrorText(wrapped), {message: 'LibreOffice exited with code 1.', detail: 'Error: source file could not be loaded'});
  assert.deepEqual(fileErrorText(new Error('LibreOffice conversion timed out after 60s.')), {message: 'LibreOffice conversion timed out after 60s.', detail: 'Retry, or open the file in its own app.'});
  const missing = fileErrorText(new Error('ENOENT: no such file or directory'));
  assert.equal(missing.detail, 'The saved tab is still open; retry after the workspace is available.');
  assert.match(missing.message, /no longer available/);
});
