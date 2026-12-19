// SecureStore (iOS Keychain) warns on, and may fail to store, any value over
// 2048 bytes. A Supabase session (access token, refresh token, user object
// with identities and metadata) often runs past that. This adapter splits
// large values across several Keychain entries.
//
// Layout for a value stored under `key`:
//   - Small value (fits in one entry): stored as-is under `key`. This is also
//     exactly what the old plain adapter wrote, so existing signed-in users
//     are read back without any migration step.
//   - Large value: chunks under `${key}__c${gen}_${i}`, then a manifest under
//     `key` of the form `__chunked_v1__:${gen}:${count}`.
//
// Each write uses a fresh generation id and only switches the manifest once
// every new chunk is written, so a crash mid-write leaves the previous
// session intact instead of a half-overwritten one. Old chunks are deleted
// after the switch.

export interface KeyValueStore {
  getItemAsync(key: string): Promise<string | null>;
  setItemAsync(key: string, value: string): Promise<void>;
  deleteItemAsync(key: string): Promise<void>;
}

const MANIFEST_PREFIX = '__chunked_v1__:';
// Stay under SecureStore's 2048-byte limit with room to spare.
export const MAX_CHUNK_BYTES = 1800;

function utf8Length(codePoint: number): number {
  if (codePoint < 0x80) return 1;
  if (codePoint < 0x800) return 2;
  if (codePoint < 0x10000) return 3;
  return 4;
}

// Split by UTF-8 byte size without cutting a surrogate pair in half.
export function splitByBytes(value: string, maxBytes: number): string[] {
  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;
  for (const char of value) {
    const bytes = utf8Length(char.codePointAt(0)!);
    if (currentBytes + bytes > maxBytes) {
      chunks.push(current);
      current = '';
      currentBytes = 0;
    }
    current += char;
    currentBytes += bytes;
  }
  if (current.length > 0 || chunks.length === 0) chunks.push(current);
  return chunks;
}

function parseManifest(raw: string): { gen: string; count: number } | null {
  if (!raw.startsWith(MANIFEST_PREFIX)) return null;
  const [gen, countStr] = raw.slice(MANIFEST_PREFIX.length).split(':');
  const count = Number(countStr);
  if (!gen || !Number.isInteger(count) || count < 1) return null;
  return { gen, count };
}

const chunkKey = (key: string, gen: string, i: number) => `${key}__c${gen}_${i}`;

// SecureStore keys allow only [A-Za-z0-9._-]; base-36 is safe.
const newGeneration = () =>
  Date.now().toString(36) + Math.floor(Math.random() * 36 ** 4).toString(36);

async function deleteChunks(store: KeyValueStore, key: string, gen: string, count: number) {
  await Promise.all(
    Array.from({ length: count }, (_, i) =>
      store.deleteItemAsync(chunkKey(key, gen, i)).catch(() => {}),
    ),
  );
}

export function createChunkedStorage(store: KeyValueStore) {
  return {
    async getItem(key: string): Promise<string | null> {
      const raw = await store.getItemAsync(key);
      if (raw == null) return null;
      const manifest = parseManifest(raw);
      if (!manifest) return raw; // small value, or legacy single-key session
      const parts = await Promise.all(
        Array.from({ length: manifest.count }, (_, i) =>
          store.getItemAsync(chunkKey(key, manifest.gen, i)),
        ),
      );
      // A missing chunk means the stored value is unusable; report no
      // session rather than handing back a truncated one.
      if (parts.some((p) => p == null)) return null;
      return parts.join('');
    },

    async setItem(key: string, value: string): Promise<void> {
      const previousRaw = await store.getItemAsync(key);
      const previous = previousRaw == null ? null : parseManifest(previousRaw);

      const chunks = splitByBytes(value, MAX_CHUNK_BYTES);
      if (chunks.length === 1 && !value.startsWith(MANIFEST_PREFIX)) {
        await store.setItemAsync(key, value);
      } else {
        const gen = newGeneration();
        for (let i = 0; i < chunks.length; i++) {
          await store.setItemAsync(chunkKey(key, gen, i), chunks[i]);
        }
        await store.setItemAsync(key, `${MANIFEST_PREFIX}${gen}:${chunks.length}`);
      }

      if (previous) await deleteChunks(store, key, previous.gen, previous.count);
    },

    async removeItem(key: string): Promise<void> {
      const raw = await store.getItemAsync(key);
      const manifest = raw == null ? null : parseManifest(raw);
      await store.deleteItemAsync(key);
      if (manifest) await deleteChunks(store, key, manifest.gen, manifest.count);
    },
  };
}
