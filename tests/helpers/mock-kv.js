export function createMockKV(getNow = () => Date.now()) {
  const store = new Map();
  const ttls = new Map();

  function isExpired(key) {
    const entry = store.get(key);
    if (!entry) return true;
    if (entry.expiresAtMs !== null && getNow() >= entry.expiresAtMs) {
      store.delete(key);
      return true;
    }
    return false;
  }

  return {
    _store: store,
    _ttls: ttls,
    async get(key, type) {
      if (isExpired(key)) return null;
      const { value } = store.get(key);
      if (type === "json") {
        return JSON.parse(value);
      }
      return value;
    },
    async put(key, value, options = {}) {
      const serialized = typeof value === "string" ? value : JSON.stringify(value);
      let expiresAtMs = null;
      if (options.expirationTtl !== undefined) {
        if (!Number.isInteger(options.expirationTtl) || options.expirationTtl < 60) {
          throw new Error(`Invalid KV expirationTtl: ${options.expirationTtl} (minimum 60)`);
        }
        ttls.set(key, options.expirationTtl);
        expiresAtMs = getNow() + options.expirationTtl * 1000;
      }
      store.set(key, { value: serialized, expiresAtMs });
    },
    async delete(key) {
      store.delete(key);
    },
  };
}
