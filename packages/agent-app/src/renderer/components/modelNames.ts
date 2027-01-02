/** Round 2 (item 11): beside its logo a model reads by its own name, without the vendor in front: "Claude Sonnet 5.5" →
 *  "Sonnet 5.5", "OpenAI GPT-6" → "GPT-6". Only company words are dropped, and only when a model name follows them, so
 *  "Gemini 3 Pro", "DeepSeek V3" and tags such as "qwen3-coder:30b" stay as they are. The picker list keeps full names. */
export function shortModelName(name: string | undefined): string {
  if (!name) return '';
  const short = name.replace(/^(?:Claude|Anthropic|OpenAI|Google)\s+(?=[A-Za-z])/, '');
  return short.length >= 2 ? short : name;
}
