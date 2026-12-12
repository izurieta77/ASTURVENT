function fechaValida(s) {
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
}

function restarDiasISO(iso, n) {
  const d = new Date(String(iso) + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - Number(n || 0));
  return d.toISOString().slice(0, 10);
}

function createReadCache(opts = {}) {
  const now = typeof opts.now === 'function' ? opts.now : () => Date.now();
  const store = new Map();

  async function getOrSet(key, ttlMs, loader) {
    const ttl = Math.max(0, Number(ttlMs) || 0);
    const entry = store.get(key);
    const ts = now();

    if (entry && entry.expiresAt > ts) {
      if (entry.pending) return entry.pending;
      return entry.value;
    }

    const pending = Promise.resolve().then(loader).then((value) => {
      store.set(key, { value, expiresAt: now() + ttl, pending: null });
      return value;
    }).catch((err) => {
      store.delete(key);
      throw err;
    });

    store.set(key, { value: undefined, expiresAt: ts + ttl, pending });
    return pending;
  }

  function clear() {
    store.clear();
  }

  return { getOrSet, clear };
}

function resolvePlanComprasDesde({ desde, hasta, hoy, maxLookbackDays }) {
  if (fechaValida(desde)) return desde;
  const limiteDias = Math.max(30, Number(maxLookbackDays) || 120);
  const hastaBase = fechaValida(hasta) ? hasta : (fechaValida(hoy) ? hoy : new Date().toISOString().slice(0, 10));
  return restarDiasISO(hastaBase, limiteDias - 1);
}

module.exports = {
  createReadCache,
  resolvePlanComprasDesde,
};
