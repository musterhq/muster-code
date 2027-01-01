import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import type {AppSettings, ThemePreference} from '../shared/domains/settings-protocol';

/** UX-19: keep Electron's nativeTheme (vibrancy material, native menus, dialogs, prefers-color-scheme in the
 *  renderer) in step with Settings > Appearance > Theme. The app ships dark; 'system' follows macOS. */
export interface ThemeTarget { themeSource: 'system' | 'dark' | 'light' }

export function themeFromSettingsResult(result: unknown): ThemePreference | undefined {
  const values = (result as {values?: Partial<AppSettings>} | null | undefined)?.values;
  const theme = values?.['appearance.theme'];
  return theme === 'system' || theme === 'dark' || theme === 'light' ? theme : undefined;
}

/** Returns true when the source changed. */
export function applyThemeSource(target: ThemeTarget, theme: ThemePreference | undefined): boolean {
  const next = theme ?? 'dark';
  if (target.themeSource === next) return false;
  target.themeSource = next;
  return true;
}

/** Solid window fill for platforms without vibrancy, matching --bg of the painted theme. */
export function windowBackground(shouldUseDarkColors: boolean): string {
  return shouldUseDarkColors ? '#111111' : '#fbfbfb';
}

/** #1265: the theme saved in Settings › Appearance, read straight from agent-data/settings.json so the first window
 *  (the welcome window, before the runtime starts) paints in it. undefined when nothing is saved yet. */
export function savedThemePreference(userData: string): ThemePreference | undefined {
  try { return themeFromSettingsResult(JSON.parse(readFileSync(join(userData, 'agent-data', 'settings.json'), 'utf8'))); }
  catch { return undefined; }
}
