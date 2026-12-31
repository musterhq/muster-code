/**
 * #html-preview: the active Muster theme as the CSS variables an agent page reads (shared/html-render.ts). Read from the live
 * tokens through richTheme.ts, so Light, Dark, System, the built-in and imported colour themes all reach the page, and a theme
 * change reaches an open page through one message (no reload). #1249: the reference's full token set, mapped from Muster's
 * tokens by `htmlRenderVariables` (the same mapping main uses for the stock themes); the page sits on the thread background.
 */
import {useMemo} from 'react';
import {htmlRenderVariables, type HtmlRenderTheme} from '../shared/html-render';
import {mix, readRichTheme, token, useRichThemeSignature} from './richTheme';

export function readHtmlRenderTheme(): HtmlRenderTheme {
  const theme = readRichTheme();
  const bg = token('bg', theme.bg), accent = theme.accent;
  const hue = (name: string) => token(name, accent);
  return {
    appearance: theme.dark ? 'dark' : 'light',
    variables: htmlRenderVariables({
      bg, raised: token('bg-raised', bg), menu: token('bg-menu', bg), text: theme.text, accent, onAccent: token('on-accent', bg), focus: token('focus-ring', accent),
      primary: token('primary-bg', theme.text), onPrimary: token('primary-fg', bg), danger: theme.danger, ok: hue('ok'), warn: hue('warn'), info: hue('info'),
      chart: [hue('file-teal'), hue('file-yellow'), hue('file-purple'), hue('file-red'), hue('file-green')],
      font: theme.font, mono: theme.mono,
    }, mix),
  };
}

/** Re-read only when the theme actually changes (richThemeSignature), never per render. */
export function useHtmlRenderTheme(): HtmlRenderTheme {
  const signature = useRichThemeSignature();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => readHtmlRenderTheme(), [signature]);
}
