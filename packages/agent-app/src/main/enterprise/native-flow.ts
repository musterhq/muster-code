// Native Flow. See native-flow.test.ts for the secret and daemon boundaries.
const fail = (): never => {
  throw new Error('Invalid interactive Flow request.');
};
function field(s: unknown, max: number, required = false): string {
  if (s == null && !required) return '';
  if (typeof s !== 'string' || s.length > max || (required && !s.trim()) || s.includes('\0')) fail();
  return s as string;
}
export function nativeRequest(args: Record<string, string>): Record<string, string> {
  const action = field(args.action, 12, true);
  const out: Record<string, string> = { workspace: field(args.workspace, 140, true), action };
  if (args.password && (action !== 'decide' || args.decision !== 'approve')) fail();
  if (action === 'start') {
    out.prompt = field(args.prompt, 4000, true);
    out.request_id = field(args.request_id, 36, true);
    if (!/^[0-9a-f-]{36}$/.test(out.request_id)) fail();
    return out;
  }
  out.flow_session = field(args.sid, 140, true);
  if (action === 'poll' || action === 'stop') return out;
  if (action !== 'screen' && action !== 'decide') fail();
  if (args.decision !== 'approve' && args.decision !== 'deny') fail();
  out.decision = args.decision;
  out.challenge = field(args.challenge, 200, true);
  if (action === 'screen' && out.decision === 'approve') out.screen = field(args.screen, 6000, true);
  if (args.password) out.password = field(args.password, 4096, true);
  return out;
}

export function nativeResponse(input: unknown, site: string) {
  const data = input as Record<string, unknown>;
  if (
    !data ||
    data.site_id !== site ||
    !Array.isArray(data.events) ||
    !Array.isArray(data.cards) ||
    data.cards.length > 50 ||
    data.events.length > 60
  )
    throw new Error('Invalid workspace.');
  return {
    sid: field(data.sid, 140, data.state !== 'budget'),
    state: field(data.state, 48, true),
    model: field(data.model, 140, data.state !== 'budget'),
    screen: field(data.screen, 64),
    events: data.events.map((e) => ({
      kind: field(e.kind, 20, true),
      body: field(e.body, 16000),
      name: field(e.name, 160),
    })),
    cards: data.cards.map((c) => ({
      id: field(c.id, 200, true),
      name: field(c.name, 160, true),
      detail: field(c.detail, 8000),
      reason: field(c.reason, 500),
      saved: c.saved === true,
    })),
  };
}
export type NativeRun = ReturnType<typeof nativeResponse>;
