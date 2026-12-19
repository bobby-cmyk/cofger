import type { AppData } from '../../src/model'

interface D1Result {
  success: boolean
  meta?: { changes?: number }
}

interface D1Statement {
  bind(...values: (string | number | null)[]): D1Statement
  first<T>(): Promise<T | null>
  run(): Promise<D1Result>
}

interface D1Database {
  prepare(query: string): D1Statement
  batch(statements: D1Statement[]): Promise<D1Result[]>
}

interface Env {
  DB: D1Database
  APP_ORIGIN?: string
  EMAIL_FROM?: string
  RESEND_API_KEY?: string
  LOCAL_AUTH_BYPASS?: string
  CF_PAGES_BRANCH?: string
}

interface AuthUser {
  id: string
  email: string
}

interface RequestContext {
  request: Request
  env: Env
}

const SESSION_COOKIE = 'cofger_session'
const MAGIC_LINK_TTL = 15 * 60 * 1000
const SESSION_TTL = 30 * 24 * 60 * 60 * 1000
const LOGIN_RATE_WINDOW = 15 * 60 * 1000
const LOGIN_RATE_LIMIT = 3
const MAX_JOURNAL_BYTES = 1_000_000

function jsonResponse(body: unknown, status = 200, headers: HeadersInit = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      ...headers,
    },
  })
}

function errorResponse(message: string, status: number) {
  return jsonResponse({ error: message }, status)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isAppData(value: unknown): value is AppData {
  if (!isRecord(value)) return false
  return (
    typeof value.currency === 'string' &&
    ['beans', 'waters', 'recipes', 'equipment', 'profiles', 'brews'].every((key) => Array.isArray(value[key])) &&
    ['lastUsedRecipeId', 'lastUsedProfileId', 'lastUsedBeanId', 'lastUsedWaterId'].every(
      (key) => typeof value[key] === 'string',
    )
  )
}

async function readJson(request: Request, maxBytes: number): Promise<unknown | Response> {
  const contentLength = Number(request.headers.get('Content-Length') ?? 0)
  if (contentLength > maxBytes) return errorResponse('Request body is too large.', 413)

  const text = await request.text()
  if (new TextEncoder().encode(text).length > maxBytes) {
    return errorResponse('Request body is too large.', 413)
  }

  try {
    return JSON.parse(text) as unknown
  } catch {
    return errorResponse('Request body must be valid JSON.', 400)
  }
}

function appOrigin(request: Request, env: Env): string {
  return env.APP_ORIGIN ? new URL(env.APP_ORIGIN).origin : new URL(request.url).origin
}

function hasExpectedOrigin(request: Request, env: Env): boolean {
  const origin = request.headers.get('Origin')
  if (!origin) return false
  try {
    return new URL(origin).origin === appOrigin(request, env)
  } catch {
    return false
  }
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function sessionCookie(value: string, request: Request, maxAge: number): string {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : ''
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}`
}

function getCookie(request: Request, name: string): string | null {
  const cookie = request.headers.get('Cookie')
  if (!cookie) return null
  for (const part of cookie.split(';')) {
    const [key, ...value] = part.trim().split('=')
    if (key === name) return value.join('=') || null
  }
  return null
}

async function getSession(request: Request, env: Env): Promise<AuthUser | null> {
  const token = getCookie(request, SESSION_COOKIE)
  if (!token) return null
  const tokenHash = await sha256(token)
  const now = Date.now()
  return env.DB.prepare(
    `SELECT users.id, users.email
     FROM sessions
     JOIN users ON users.id = sessions.user_id
     WHERE sessions.token_hash = ? AND sessions.expires_at > ?`,
  )
    .bind(tokenHash, now)
    .first<AuthUser>()
}

function escapeHtml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

function isLocalAuthBypass(env: Env): boolean {
  return env.LOCAL_AUTH_BYPASS === '1' && env.CF_PAGES_BRANCH === 'local'
}

async function createSession(request: Request, env: Env, email: string): Promise<Response> {
  const now = Date.now()
  await env.DB.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?) ON CONFLICT(email) DO NOTHING')
    .bind(crypto.randomUUID(), email, now)
    .run()
  const user = await env.DB.prepare('SELECT id, email FROM users WHERE email = ?')
    .bind(email)
    .first<AuthUser>()
  if (!user) throw new Error('Email did not resolve to an account.')

  const sessionToken = randomToken()
  const sessionHash = await sha256(sessionToken)
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run()
  await env.DB.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .bind(sessionHash, user.id, now + SESSION_TTL)
    .run()

  return jsonResponse(
    { user },
    200,
    { 'Set-Cookie': sessionCookie(sessionToken, request, SESSION_TTL / 1000) },
  )
}

async function requestLoginLink(request: Request, env: Env): Promise<Response> {
  if (!hasExpectedOrigin(request, env)) return errorResponse('Request origin is not allowed.', 403)
  const localAuthBypass = isLocalAuthBypass(env)
  if (!localAuthBypass && (!env.RESEND_API_KEY || !env.EMAIL_FROM)) {
    return errorResponse('Sign-in email is not configured. Set RESEND_API_KEY and EMAIL_FROM.', 503)
  }

  const body = await readJson(request, 4096)
  if (body instanceof Response) return body
  if (!isRecord(body) || typeof body.email !== 'string') {
    return errorResponse('Enter a valid email address.', 400)
  }

  const email = body.email.trim().toLowerCase()
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return errorResponse('Enter a valid email address.', 400)
  }

  if (localAuthBypass) return createSession(request, env, email)

  const now = Date.now()
  await env.DB.prepare('DELETE FROM login_requests WHERE created_at < ?').bind(now - 24 * 60 * 60 * 1000).run()
  const count = await env.DB.prepare(
    'SELECT COUNT(*) AS count FROM login_requests WHERE email = ? AND created_at > ?',
  )
    .bind(email, now - LOGIN_RATE_WINDOW)
    .first<{ count: number }>()

  if ((count?.count ?? 0) >= LOGIN_RATE_LIMIT) {
    return errorResponse('Too many sign-in links requested. Try again in a few minutes.', 429)
  }
  await env.DB.prepare('INSERT INTO login_requests (email, created_at) VALUES (?, ?)').bind(email, now).run()

  const token = randomToken()
  const tokenHash = await sha256(token)
  await env.DB.prepare('DELETE FROM magic_links WHERE expires_at < ? OR used_at IS NOT NULL').bind(now).run()
  await env.DB.prepare(
    'INSERT INTO magic_links (token_hash, email, expires_at, used_at) VALUES (?, ?, ?, NULL)',
  )
    .bind(tokenHash, email, now + MAGIC_LINK_TTL)
    .run()

  const link = new URL('/', appOrigin(request, env))
  link.searchParams.set('token', token)

  let emailResponse: Response
  try {
    emailResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: env.EMAIL_FROM,
        to: [email],
        subject: 'Your Cofger sign-in link',
        html: `<p>Use this link to sign in to Cofger. It expires in 15 minutes.</p><p><a href="${escapeHtml(link.href)}">Sign in to Cofger</a></p><p>If you didn't request this link, you can ignore this email.</p>`,
        text: `Use this link to sign in to Cofger. It expires in 15 minutes:\n\n${link.href}\n\nIf you didn't request this link, you can ignore this email.`,
      }),
    })
  } catch (error) {
    console.error('Could not connect to the email provider.', error)
    await env.DB.prepare('DELETE FROM magic_links WHERE token_hash = ?').bind(tokenHash).run()
    return errorResponse('Could not send the sign-in email. Please try again.', 502)
  }

  if (!emailResponse.ok) {
    console.error('Email provider rejected a sign-in email.', emailResponse.status)
    await env.DB.prepare('DELETE FROM magic_links WHERE token_hash = ?').bind(tokenHash).run()
    return errorResponse('Could not send the sign-in email. Please try again.', 502)
  }

  return jsonResponse({ message: 'If that address can receive email, a sign-in link is on its way.' })
}

async function verifyLoginLink(request: Request, env: Env): Promise<Response> {
  if (!hasExpectedOrigin(request, env)) return errorResponse('Request origin is not allowed.', 403)
  const body = await readJson(request, 4096)
  if (body instanceof Response) return body
  if (!isRecord(body) || typeof body.token !== 'string' || body.token.length > 128) {
    return errorResponse('This sign-in link is invalid or has expired.', 400)
  }

  const now = Date.now()
  const tokenHash = await sha256(body.token)
  const magicLink = await env.DB.prepare(
    'SELECT email FROM magic_links WHERE token_hash = ? AND expires_at > ? AND used_at IS NULL',
  )
    .bind(tokenHash, now)
    .first<{ email: string }>()
  if (!magicLink) return errorResponse('This sign-in link is invalid or has expired.', 400)

  const consumed = await env.DB.prepare(
    'UPDATE magic_links SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?',
  )
    .bind(now, tokenHash, now)
    .run()
  if (consumed.meta?.changes !== 1) return errorResponse('This sign-in link is invalid or has expired.', 400)

  return createSession(request, env, magicLink.email)
}

async function journalEndpoint(request: Request, env: Env): Promise<Response> {
  const user = await getSession(request, env)
  if (!user) return errorResponse('Sign in to access your journal.', 401)

  if (request.method === 'GET') {
    const row = await env.DB.prepare('SELECT data_json FROM journals WHERE user_id = ?')
      .bind(user.id)
      .first<{ data_json: string }>()
    return jsonResponse({ data: row ? JSON.parse(row.data_json) as AppData : null })
  }

  if (request.method !== 'PUT') return errorResponse('Method not allowed.', 405)
  if (!hasExpectedOrigin(request, env)) return errorResponse('Request origin is not allowed.', 403)

  const body = await readJson(request, MAX_JOURNAL_BYTES)
  if (body instanceof Response) return body
  if (!isAppData(body)) return errorResponse('Journal data has an invalid shape.', 400)

  const now = Date.now()
  await env.DB.prepare(
    `INSERT INTO journals (user_id, data_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at`,
  )
    .bind(user.id, JSON.stringify(body), now)
    .run()
  return jsonResponse({ savedAt: now })
}

async function deleteAccount(request: Request, env: Env): Promise<Response> {
  if (!hasExpectedOrigin(request, env)) return errorResponse('Request origin is not allowed.', 403)
  const user = await getSession(request, env)
  if (!user) return errorResponse('Sign in to access your account.', 401)

  const results = await env.DB.batch([
    env.DB.prepare('DELETE FROM magic_links WHERE email = ?').bind(user.email),
    env.DB.prepare('DELETE FROM login_requests WHERE email = ?').bind(user.email),
    env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id),
  ])
  if (results.some((result) => !result.success)) {
    throw new Error('The database did not complete account deletion.')
  }

  return jsonResponse(
    { ok: true },
    200,
    { 'Set-Cookie': sessionCookie('', request, 0) },
  )
}

export async function onRequest({ request, env }: RequestContext): Promise<Response> {
  const { pathname } = new URL(request.url)

  try {
    if (pathname === '/api/auth/request-link' && request.method === 'POST') {
      return await requestLoginLink(request, env)
    }

    if (pathname === '/api/auth/verify' && request.method === 'POST') {
      return await verifyLoginLink(request, env)
    }

    if (pathname === '/api/auth/me' && request.method === 'GET') {
      const user = await getSession(request, env)
      return user ? jsonResponse({ user }) : errorResponse('Sign in to continue.', 401)
    }

    if (pathname === '/api/auth/logout' && request.method === 'POST') {
      if (!hasExpectedOrigin(request, env)) return errorResponse('Request origin is not allowed.', 403)
      const token = getCookie(request, SESSION_COOKIE)
      if (token) {
        await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await sha256(token)).run()
      }
      return jsonResponse(
        { ok: true },
        200,
        { 'Set-Cookie': sessionCookie('', request, 0) },
      )
    }

    if (pathname === '/api/account') {
      if (request.method !== 'DELETE') return errorResponse('Method not allowed.', 405)
      return await deleteAccount(request, env)
    }

    if (pathname === '/api/journal') return await journalEndpoint(request, env)
    return errorResponse('Not found.', 404)
  } catch (error) {
    console.error('Cofger API request failed.', error)
    return errorResponse('The request could not be completed. Please try again.', 500)
  }
}
