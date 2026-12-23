import crypto from 'node:crypto';
import type { Request } from 'express';

export interface RateLimitResult {
  allowed: boolean;
  reason?: 'ip_minute' | 'ip_hour' | 'daily_cap';
  retryAfterSeconds?: number;
}

export interface RateLimiterOptions {
  perMinuteLimit?: number;
  perHourLimit?: number;
  dailyLimit?: number;
  now?: () => number;
}

export class ChatRateLimiter {
  private readonly perMinuteLimit: number;
  private readonly perHourLimit: number;
  private readonly dailyLimit: number;
  private readonly now: () => number;
  private readonly ipHits = new Map<string, number[]>();
  private dailyKey = '';
  private dailyCount = 0;

  constructor(options: RateLimiterOptions = {}) {
    this.perMinuteLimit = options.perMinuteLimit ?? 10;
    this.perHourLimit = options.perHourLimit ?? 40;
    this.dailyLimit = options.dailyLimit ?? 1000;
    this.now = options.now ?? (() => Date.now());
  }

  private hashIp(ip: string): string {
    return crypto.createHash('sha256').update(ip).digest('hex').slice(0, 16);
  }

  private getUtcDayKey(ts: number): string {
    return new Date(ts).toISOString().slice(0, 10);
  }

  private prune(ts: number): void {
    const hourAgo = ts - 3_600_000;
    for (const [key, hits] of this.ipHits.entries()) {
      const kept = hits.filter((t) => t > hourAgo);
      if (kept.length === 0) {
        this.ipHits.delete(key);
      } else {
        this.ipHits.set(key, kept);
      }
    }
  }

  checkAndRecord(rawIp: string): RateLimitResult {
    const ts = this.now();
    const dayKey = this.getUtcDayKey(ts);
    if (dayKey !== this.dailyKey) {
      this.dailyKey = dayKey;
      this.dailyCount = 0;
    }

    if (this.dailyCount >= this.dailyLimit) {
      return { allowed: false, reason: 'daily_cap', retryAfterSeconds: 3600 };
    }

    if (this.ipHits.size > 2000) {
      this.prune(ts);
    }

    const key = this.hashIp(rawIp || 'unknown');
    const hourAgo = ts - 3_600_000;
    const minuteAgo = ts - 60_000;

    const existing = (this.ipHits.get(key) ?? []).filter((t) => t > hourAgo);
    const inLastMinute = existing.filter((t) => t > minuteAgo);

    if (inLastMinute.length >= this.perMinuteLimit) {
      const oldestInMinute = inLastMinute[0] ?? ts;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestInMinute + 60_000 - ts) / 1000));
      this.ipHits.set(key, existing);
      return { allowed: false, reason: 'ip_minute', retryAfterSeconds };
    }

    if (existing.length >= this.perHourLimit) {
      const oldestInHour = existing[0] ?? ts;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldestInHour + 3_600_000 - ts) / 1000));
      this.ipHits.set(key, existing);
      return { allowed: false, reason: 'ip_hour', retryAfterSeconds };
    }

    existing.push(ts);
    this.ipHits.set(key, existing);
    this.dailyCount += 1;
    return { allowed: true };
  }
}

export function extractClientIp(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    const parts = xff
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    // Cloud Run appends the real client IP to X-Forwarded-For; take the rightmost non-empty value.
    if (parts.length > 0) {
      return parts[parts.length - 1] ?? 'unknown';
    }
  }
  return req.ip || req.socket.remoteAddress || 'unknown';
}

export function isSameOriginRequest(req: Request): boolean {
  const hostHeader = (
    (typeof req.headers['x-forwarded-host'] === 'string' && req.headers['x-forwarded-host']) ||
    req.headers.host ||
    ''
  )
    .split(',')[0]
    ?.trim()
    .toLowerCase();

  if (!hostHeader) return false;

  const originHeader = req.headers.origin;
  const refererHeader = req.headers.referer;

  const checkUrlMatchesHost = (rawUrl: string): boolean => {
    try {
      const parsed = new URL(rawUrl);
      const urlHost = parsed.host.toLowerCase();
      if (urlHost === hostHeader) return true;
      // Allow localhost / 127.0.0.1 parity during local development only.
      const stripLocal = (h: string) => h.replace(/^127\.0\.0\.1(?=:|$)/, 'localhost');
      return stripLocal(urlHost) === stripLocal(hostHeader) && stripLocal(hostHeader).startsWith('localhost');
    } catch {
      return false;
    }
  };

  if (typeof originHeader === 'string' && originHeader.trim()) {
    return checkUrlMatchesHost(originHeader);
  }
  if (typeof refererHeader === 'string' && refererHeader.trim()) {
    return checkUrlMatchesHost(refererHeader);
  }

  // Allow non-browser same-host local test requests when neither Origin nor Referer is present.
  return hostHeader.startsWith('localhost') || hostHeader.startsWith('127.0.0.1');
}
