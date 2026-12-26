// Android also delivers the browser callback to Router. Only the in-flight
// auth session consumes the code. Never save it in personal navigation state.
export function redirectSystemPath({path}: {path: string; initial: boolean}) {
  return path.startsWith('muster://enterprise/callback') ? '/' : path;
}
