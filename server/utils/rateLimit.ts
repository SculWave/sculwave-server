/**
 * Small in-memory fixed-window rate limiter. Enough for one self-hosted node; the counters reset on
 * restart, which is fine for abuse protection.
 */
type Entry = { count: number; resetAt: number }

export class RateLimiter {
  private readonly hits = new Map<string, Entry>()

  private readonly max: number
  private readonly windowMs: number

  constructor(max: number, windowMs: number) {
    this.max = max
    this.windowMs = windowMs
  }

  /** Counts one attempt. Returns false when the key is over the limit. */
  allow(key: string | undefined): boolean {
    if (!key) return true
    const now = Date.now()
    const entry = this.hits.get(key)

    if (!entry || entry.resetAt <= now) {
      this.hits.set(key, { count: 1, resetAt: now + this.windowMs })
      this.prune(now)
      return true
    }

    entry.count += 1
    return entry.count <= this.max
  }

  private prune(now: number) {
    if (this.hits.size < 5000) return
    for (const [key, entry] of this.hits) if (entry.resetAt <= now) this.hits.delete(key)
  }
}
