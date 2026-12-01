import { createHmac } from 'node:crypto'

export const authRateLimitPolicies = Object.freeze({
  login: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 60, subjectLimit: 10 }),
  forgotPassword: Object.freeze({ windowMs: 60 * 60 * 1000, ipLimit: 60, subjectLimit: 5 }),
  resetPassword: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 60, subjectLimit: 8 }),
  changePassword: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 60, subjectLimit: 10 }),
})

const consumeSql = `
  INSERT INTO auth_rate_limit_buckets(bucket_key, window_started_at, request_count, updated_at)
  VALUES ($1, clock_timestamp(), 1, clock_timestamp())
  ON CONFLICT (bucket_key) DO UPDATE SET
    window_started_at = CASE
      WHEN auth_rate_limit_buckets.window_started_at <= clock_timestamp() - ($2 * INTERVAL '1 millisecond')
      THEN clock_timestamp() ELSE auth_rate_limit_buckets.window_started_at END,
    request_count = CASE
      WHEN auth_rate_limit_buckets.window_started_at <= clock_timestamp() - ($2 * INTERVAL '1 millisecond')
      THEN 1 ELSE LEAST(auth_rate_limit_buckets.request_count + 1, $3 + 1) END,
    updated_at = clock_timestamp()
  RETURNING request_count,
    GREATEST(1, CEIL(EXTRACT(EPOCH FROM (
      window_started_at + ($2 * INTERVAL '1 millisecond') - clock_timestamp()
    ))))::int AS retry_after_seconds
`

const readSql = `
  SELECT request_count,
    GREATEST(1, CEIL(EXTRACT(EPOCH FROM (
      window_started_at + ($2 * INTERVAL '1 millisecond') - clock_timestamp()
    ))))::int AS retry_after_seconds
  FROM auth_rate_limit_buckets
  WHERE bucket_key = $1
    AND window_started_at > clock_timestamp() - ($2 * INTERVAL '1 millisecond')
`

export function createPostgresRateLimitStore(runQuery) {
  let writesSinceCleanup = 0

  return {
    async consume(key, windowMs, limit) {
      const result = await runQuery(consumeSql, [key, windowMs, limit])
      writesSinceCleanup += 1
      if (writesSinceCleanup >= 256) {
        writesSinceCleanup = 0
        void runQuery(`DELETE FROM auth_rate_limit_buckets
          WHERE bucket_key IN (
            SELECT bucket_key FROM auth_rate_limit_buckets
            WHERE updated_at < clock_timestamp() - INTERVAL '24 hours'
            ORDER BY updated_at LIMIT 500
          )`).catch(() => {})
      }
      return result.rows[0]
    },
    async read(key, windowMs) {
      return (await runQuery(readSql, [key, windowMs])).rows[0] || null
    },
    async clear(key) {
      await runQuery('DELETE FROM auth_rate_limit_buckets WHERE bucket_key = $1', [key])
    },
  }
}

export function createAuthRateLimiter({ store, secret }) {
  if (!store || typeof store.consume !== 'function' || typeof store.read !== 'function' || typeof store.clear !== 'function') {
    throw new TypeError('A persistent rate-limit store is required.')
  }
  if (typeof secret !== 'string' || secret.length < 32) throw new TypeError('A stable rate-limit key secret is required.')

  const keyFor = (scope, value) => createHmac('sha256', secret).update(`${scope}\0${value}`).digest('hex')

  async function bucketResult(scope, value, windowMs, limit, consume) {
    const key = keyFor(scope, value)
    const row = consume ? await store.consume(key, windowMs, limit) : await store.read(key, windowMs)
    const count = Number(row?.request_count || 0)
    const retryAfterSeconds = Math.max(1, Number(row?.retry_after_seconds || Math.ceil(windowMs / 1000)))
    return { allowed: count <= limit, count, retryAfterSeconds, key }
  }

  return {
    async consumeRequest({ scope, ip, subject, policy }) {
      const ipResult = await bucketResult(`${scope}:ip`, ip, policy.windowMs, policy.ipLimit, true)
      if (!ipResult.allowed) return { ...ipResult, limitedBy: 'ip', retryAfterSeconds: ipResult.retryAfterSeconds }

      const subjectResult = await bucketResult(
        `${scope}:subject-ip`, `${ip}\0${subject}`,
        policy.windowMs, policy.subjectLimit, true,
      )
      if (!subjectResult.allowed) return { ...subjectResult, limitedBy: 'subject-ip', retryAfterSeconds: subjectResult.retryAfterSeconds }
      return { allowed: true, remaining: Math.min(policy.ipLimit - ipResult.count, policy.subjectLimit - subjectResult.count) }
    },
    async clearSubject(scope, ip, subject) {
      await store.clear(keyFor(`${scope}:subject-ip`, `${ip}\0${subject}`))
    },
    async isBlocked({ scope, ip, subject, policy }) {
      const ipResult = await bucketResult(`${scope}:ip`, ip, policy.windowMs, policy.ipLimit, false)
      if (!ipResult.allowed) return { ...ipResult, limitedBy: 'ip' }
      const subjectResult = await bucketResult(`${scope}:subject-ip`, `${ip}\0${subject}`, policy.windowMs, policy.subjectLimit, false)
      if (!subjectResult.allowed) return { ...subjectResult, limitedBy: 'subject-ip' }
      return { allowed: true }
    },
  }
}

export function createAuthRateLimitMiddleware({ limiter, scope, policy, subjectFrom }) {
  return async (req, res, next) => {
    try {
      const ip = String(req.ip || req.socket?.remoteAddress || 'unknown')
      const subject = String(subjectFrom(req) || '').trim().toLowerCase()
      const result = await limiter.consumeRequest({ scope, ip, subject, policy })
      if (!result.allowed) {
        res.set('Retry-After', String(result.retryAfterSeconds))
        res.set('Cache-Control', 'no-store')
        return res.status(429).json({ error: 'Too many authentication attempts. Please wait before trying again.' })
      }
      req.authRateLimitContext = { scope, ip, subject }
      return next()
    } catch (error) {
      return next(error)
    }
  }
}

export const clearRequestSubjectRateLimit = (req, limiter) => {
  const context = req.authRateLimitContext
  if (!context) return Promise.resolve()
  return limiter.clearSubject(context.scope, context.ip, context.subject)
}

export const createAuthRateLimitMiddlewareFor = (limiter, scope, subjectFrom) => createAuthRateLimitMiddleware({
  limiter,
  scope,
  policy: authRateLimitPolicies[scope],
  subjectFrom,
})
