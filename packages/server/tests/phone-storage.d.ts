// Contract of the in-memory module registered by tests/phone-client.ts.
// The server test runner has no Expo runtime. The mobile project typechecks
// its real native implementation separately against the installed SDK.
declare module 'expo-secure-store' {
  export function getItemAsync(key: string): Promise<string | null>;
  export function setItemAsync(key: string, value: string): Promise<void>;
  export function deleteItemAsync(key: string): Promise<void>;
}
