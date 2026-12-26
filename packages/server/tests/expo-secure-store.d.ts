/**
 * The part of the phone's secure storage that packages/mobile/src/hostedClient.ts uses, so this package type-checks where the
 * phone app's packages are not installed. phone-client.ts supplies the matching stand-in when the tests run.
 */
declare module 'expo-secure-store' {
  export function getItemAsync(key: string): Promise<string | null>;
  export function setItemAsync(key: string, value: string): Promise<void>;
  export function deleteItemAsync(key: string): Promise<void>;
}
