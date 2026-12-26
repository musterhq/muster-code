import { registerHooks } from 'node:module';
import type * as HostedClient from '../../mobile/src/hostedClient.ts';

/**
 * The phone's own client code (packages/mobile/src/hostedClient.ts), signed in to a test server over HTTP. Only the phone's
 * secure storage is replaced, by a Map.
 */
type Client = typeof HostedClient;
let serial = 0;
// The phone's number is part of the address, so each phone gets its own storage: signing in on one must not revoke the other.
const store = (n: string) => 'data:text/javascript,' + encodeURIComponent(`/* ${n} */` + 'const m=new Map();export const getItemAsync=async k=>m.get(k)??null,setItemAsync=async(k,v)=>void m.set(k,v),deleteItemAsync=async k=>void m.delete(k);');
registerHooks({ resolve(specifier, context, next) {
  if (specifier === 'expo-secure-store') return { url: store(new URL(context.parentURL!).search), shortCircuit: true };
  // The app's bundler finds files without an extension; Node wants it written.
  if (specifier.startsWith('.') && context.parentURL?.includes('/packages/mobile/src/') && !/\.\w+$/.test(specifier)) return next(`${specifier}.ts`, context);
  return next(specifier, context);
} });

/** A separate phone: its own module copy, so two people can be signed in at once. */
export async function phone(url: string, username: string, password: string): Promise<Client> {
  const client = await import(`../../mobile/src/hostedClient.ts?phone=${++serial}`) as Client;
  await client.signIn(url, username, password);
  return client;
}
