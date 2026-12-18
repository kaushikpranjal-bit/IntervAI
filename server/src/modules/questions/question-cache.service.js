/**
 * Bounded In-Memory Cache with TTL and LRU Eviction
 * Used to avoid redundant LLM calls for question hints, explanations, and complexity analysis.
 */
class QuestionCacheService {
  constructor(maxSize = 500, defaultTtlMs = 60 * 60 * 1000) {
    this.maxSize = maxSize;
    this.defaultTtlMs = defaultTtlMs;
    this.cache = new Map();
  }

  generateKey(questionId, actionType, subKey = '') {
    return `${String(questionId)}:${actionType}:${String(subKey)}`;
  }

  get(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;

    if (Date.now() > entry.expiresAt) {
      this.cache.delete(key);
      return null;
    }

    // Refresh LRU position by re-inserting
    this.cache.delete(key);
    this.cache.set(key, entry);
    return entry.value;
  }

  set(key, value, ttlMs = this.defaultTtlMs) {
    if (this.cache.has(key)) {
      this.cache.delete(key);
    } else if (this.cache.size >= this.maxSize) {
      // Evict oldest entry (first item in Map)
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey) this.cache.delete(oldestKey);
    }

    this.cache.set(key, {
      value,
      expiresAt: Date.now() + ttlMs,
      createdAt: Date.now()
    });
  }

  delete(key) {
    return this.cache.delete(key);
  }

  clear() {
    this.cache.clear();
  }

  stats() {
    return {
      size: this.cache.size,
      maxSize: this.maxSize
    };
  }
}

const questionCacheService = new QuestionCacheService();

module.exports = {
  questionCacheService,
  QuestionCacheService
};
