import { safeStorage } from 'electron';

export interface SecretCipher {
  encrypt(value: string): Promise<Buffer>;
  decrypt(value: Buffer): Promise<string>;
}

/** Saved keys are encrypted with the operating system's keychain. */
export const keychainCipher: SecretCipher = {
  encrypt: (value) => safeStorage.encryptStringAsync(value),
  decrypt: async (value) => (await safeStorage.decryptStringAsync(value)).result,
};
