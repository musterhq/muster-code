export function postTime(creation: unknown) {
  if (creation === null || creation === undefined || creation === '') return undefined;
  const when = new Date(Number(creation));
  return Number.isFinite(when.getTime()) ? when : undefined;
}

export function feedKey(workspace: string, open: boolean, channel: string, root: string) {
  return JSON.stringify([workspace, open, channel, root]);
}
