export interface BoundedTtlCacheOptions<V> {
  /** Plafond de mémoire retenue, en octets approximatifs (clés et valeurs comprises). */
  maxBytes?: number;
  /** Taille approximative d'une valeur. Défaut : longueur du JSON sérialisé. */
  sizeOf?: (value: V) => number;
}

/**
 * Cache mémoire borné avec TTL : éviction de l'entrée la plus ancienne au
 * dépassement du nombre d'entrées, et, si `maxBytes` est fourni, de la mémoire
 * approximative retenue.
 */
export class BoundedTtlCache<V> {
  private readonly map = new Map<string, { value: V; expiresAt: number; bytes: number }>();
  private totalBytes = 0;

  constructor(
    private readonly maxEntries: number,
    private readonly ttlMs: number,
    private readonly options: BoundedTtlCacheOptions<V> = {},
  ) {}

  /** Mémoire approximative retenue, en octets (0 sans `maxBytes`). */
  get bytes(): number {
    return this.totalBytes;
  }

  private measure(key: string, value: V): number {
    if (this.options.maxBytes === undefined) return 0;
    const v = this.options.sizeOf ? this.options.sizeOf(value) : JSON.stringify(value)?.length ?? 0;
    // Deux octets par caractère UTF-16 en mémoire, plus une charge fixe par entrée.
    return (key.length + v) * 2 + 64;
  }

  private remove(key: string): void {
    const entry = this.map.get(key);
    if (!entry) return;
    this.totalBytes -= entry.bytes;
    this.map.delete(key);
  }

  get size(): number {
    return this.map.size;
  }

  get(key: string): V | undefined {
    const entry = this.map.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= Date.now()) {
      this.remove(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: V): void {
    // Réinsertion pour que la clé passe en dernière position (la plus récente).
    this.remove(key);
    const bytes = this.measure(key, value);
    const max = this.options.maxBytes;
    // Une entrée plus grosse que tout le plafond n'est jamais retenue.
    if (max !== undefined && bytes > max) return;
    this.map.set(key, { value, expiresAt: Date.now() + this.ttlMs, bytes });
    this.totalBytes += bytes;
    while (this.map.size > this.maxEntries || (max !== undefined && this.totalBytes > max)) {
      const oldest = this.map.keys().next().value;
      if (oldest === undefined) break;
      this.remove(oldest);
    }
  }

  purgeExpired(): void {
    const now = Date.now();
    for (const [key, entry] of this.map) {
      if (entry.expiresAt <= now) this.remove(key);
    }
  }
}
