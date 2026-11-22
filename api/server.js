import 'dotenv/config'
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import express from 'express'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { Pool } from 'pg'

const STARTING_CASH = 1_000_000
const MAX_BODY_SIZE = 16 * 1024
const HEADERS_TIMEOUT_MS = 10_000
const REQUEST_TIMEOUT_MS = 30_000
const KEEP_ALIVE_TIMEOUT_MS = 5_000
const ASSETS = new Map([
  ['RELIANCE.NS', 'RELIANCE'],
  ['TCS.NS', 'TCS'],
  ['HDFCBANK.NS', 'HDFCBANK'],
  ['INFY.NS', 'INFY'],
  ['ICICIBANK.NS', 'ICICIBANK'],
  ['ITC.NS', 'ITC'],
  ['SBIN.NS', 'SBIN'],
  ['AXISBANK.NS', 'AXISBANK'],
  ['KOTAKBANK.NS', 'KOTAKBANK'],
  ['LT.NS', 'LT'],
  ['HINDUNILVR.NS', 'HINDUNILVR'],
  ['BHARTIARTL.NS', 'BHARTIARTL'],
  ['SUNPHARMA.NS', 'SUNPHARMA'],
  ['WIPRO.NS', 'WIPRO'],
  ['^NSEI', 'NIFTY 50'],
])
const DEFAULT_WATCHLIST = ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'ICICIBANK.NS']
const TRADABLE_SYMBOLS = new Set([...ASSETS.keys()].filter((symbol) => symbol !== '^NSEI'))
const CHART_RANGES = new Set(['1d', '5d', '1mo', '1y'])
const CHART_INTERVALS = new Set(['1m', '5m', '15m', '1d', '1wk'])
const DEFAULT_DATA_DIRECTORY = fileURLToPath(new URL('./data/accounts/', import.meta.url))
const DATA_DIRECTORY = resolve(process.env.TANDEM_DATA_DIRECTORY || DEFAULT_DATA_DIRECTORY)
const USER_DATA_FILE = resolve(process.env.TANDEM_USER_DATA_FILE
  || (process.env.TANDEM_DATA_DIRECTORY
    ? resolve(DATA_DIRECTORY, '..', 'users.json')
    : fileURLToPath(new URL('./data/users.json', import.meta.url))))
const DIST_DIRECTORY = resolve(fileURLToPath(new URL('../dist/', import.meta.url)))

class HttpError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
  response.end(JSON.stringify(value))
}

function setSecurityHeaders(response) {
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  response.setHeader('X-Frame-Options', 'DENY')
  response.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()')
}

function configureHttpServer(server) {
  server.headersTimeout = HEADERS_TIMEOUT_MS
  server.requestTimeout = REQUEST_TIMEOUT_MS
  server.keepAliveTimeout = KEEP_ALIVE_TIMEOUT_MS
  server.maxHeadersCount = 100
  server.maxRequestsPerSocket = 1_000
  return server
}

function initialAccount() {
  return { cash: STARTING_CASH, holdings: {}, trades: [], lessonsCompleted: [], watchlist: DEFAULT_WATCHLIST }
}

function validateStoredAccount(account) {
  if (!account || typeof account !== 'object' || Array.isArray(account)
    || !Number.isFinite(account.cash) || account.cash < 0
    || !account.holdings || typeof account.holdings !== 'object' || Array.isArray(account.holdings)
    || !Array.isArray(account.trades) || account.trades.length > 30
    || (account.watchlist !== undefined && (!Array.isArray(account.watchlist)
      || account.watchlist.length > ASSETS.size
      || new Set(account.watchlist).size !== account.watchlist.length
      || account.watchlist.some((symbol) => typeof symbol !== 'string' || !ASSETS.has(symbol))))
    || (account.lessonsCompleted !== undefined && (!Array.isArray(account.lessonsCompleted)
      || account.lessonsCompleted.some((lesson) => typeof lesson !== 'string' || lesson.length > 64)))) {
    throw new Error('The saved paper account has an invalid format.')
  }

  for (const [symbol, holding] of Object.entries(account.holdings)) {
    if (!TRADABLE_SYMBOLS.has(symbol) || !holding || !Number.isFinite(holding.shares) || holding.shares <= 0
      || !Number.isFinite(holding.averageCost) || holding.averageCost < 0) {
      throw new Error('The saved paper account contains an invalid holding.')
    }
  }

  for (const trade of account.trades) {
    if (!trade || typeof trade.id !== 'string' || !TRADABLE_SYMBOLS.has(trade.symbol)
      || !['buy', 'sell'].includes(trade.side) || !Number.isFinite(trade.shares) || trade.shares <= 0
      || !Number.isFinite(trade.price) || trade.price <= 0 || !Number.isFinite(trade.time)) {
      throw new Error('The saved paper account contains an invalid trade.')
    }
    if (trade.note !== undefined && (typeof trade.note !== 'string' || trade.note.length > 500)) {
      throw new Error('The saved paper account contains an invalid trade note.')
    }
  }
}

async function loadAccount(dataFile) {
  let serialized
  try {
    serialized = await readFile(dataFile, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return initialAccount()
    throw error
  }

  let account
  try {
    account = JSON.parse(serialized)
  } catch {
    throw new Error('The saved paper account is not valid JSON.')
  }
  validateStoredAccount(account)
  return account
}

async function saveAccount(dataFile, account) {
  await mkdir(resolve(dataFile, '..'), { recursive: true })
  const temporaryFile = `${dataFile}.${randomUUID()}.tmp`
  await writeFile(temporaryFile, JSON.stringify(account), 'utf8')
  await rename(temporaryFile, dataFile)
}

function localLoginToken(user) {
  return createHash('sha256').update(`${user.uid}:${user.passwordHash}`).digest('hex')
}

function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return { salt, passwordHash: scryptSync(password, salt, 64).toString('hex') }
}

async function loadUsers(filePath) {
  let serialized
  try {
    serialized = await readFile(filePath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return []
    throw error
  }
  let users
  try {
    users = JSON.parse(serialized)
  } catch {
    throw new Error('The saved user registry is not valid JSON.')
  }
  if (!Array.isArray(users) || users.some((user) => !user
    || typeof user.uid !== 'string' || !/^[a-f0-9-]{36}$/i.test(user.uid)
    || typeof user.username !== 'string' || !/^[a-zA-Z0-9_]{3,24}$/.test(user.username)
    || typeof user.name !== 'string' || typeof user.email !== 'string'
    || typeof user.salt !== 'string' || typeof user.passwordHash !== 'string'
    || !/^[a-f0-9]{128}$/i.test(user.passwordHash))) {
    throw new Error('The saved user registry has an invalid format.')
  }
  return users
}

async function saveUsers(filePath, users) {
  await mkdir(resolve(filePath, '..'), { recursive: true })
  const temporaryFile = `${filePath}.${randomUUID()}.tmp`
  await writeFile(temporaryFile, JSON.stringify(users), 'utf8')
  await rename(temporaryFile, filePath)
}

function publicUser(user) {
  return { uid: user.uid, username: user.username, displayName: user.name, email: user.email }
}

async function readRequestJson(request) {
  if (!request.headers['content-type']?.toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'Send request data as JSON.')
  }

  let body = ''
  for await (const chunk of request) {
    body += chunk
    if (Buffer.byteLength(body) > MAX_BODY_SIZE) throw new HttpError(413, 'Request body is too large.')
  }

  try {
    return JSON.parse(body)
  } catch {
    throw new HttpError(400, 'Request body must contain valid JSON.')
  }
}

async function executeOrder(account, order) {
  if (!order || typeof order !== 'object' || Array.isArray(order)) {
    throw new HttpError(400, 'Order request must be a JSON object.')
  }
  const { symbol, side, quantity, price, note = '' } = order
  if (typeof symbol !== 'string' || !TRADABLE_SYMBOLS.has(symbol)) {
    throw new HttpError(400, 'Choose a listed company to trade. Indices are view-only.')
  }
  if (!['buy', 'sell'].includes(side)) throw new HttpError(400, 'Order side must be buy or sell.')
  if (!Number.isFinite(quantity) || quantity <= 0 || quantity > 1_000_000) {
    throw new HttpError(400, 'Quantity must be a positive number up to 1,000,000 shares.')
  }
  if (!Number.isFinite(price) || price <= 0 || price > 1_000_000_000) {
    throw new HttpError(400, 'A valid market price is required.')
  }
  if (typeof note !== 'string' || note.length > 500) throw new HttpError(400, 'Trade note must be 500 characters or fewer.')

  const value = quantity * price
  if (!Number.isFinite(value)) throw new HttpError(400, 'Order value is outside the supported range.')
  const holding = account.holdings[symbol] || { shares: 0, averageCost: 0 }
  if (side === 'buy' && value > account.cash) throw new HttpError(400, 'Not enough paper cash for this order.')
  if (side === 'sell' && quantity > holding.shares) {
    throw new HttpError(400, `You only hold ${holding.shares} shares to sell.`)
  }

  const shares = holding.shares + (side === 'buy' ? quantity : -quantity)
  const averageCost = side === 'buy'
    ? ((holding.shares * holding.averageCost) + value) / shares
    : holding.averageCost
  const holdings = { ...account.holdings }
  if (shares <= 0) delete holdings[symbol]
  else holdings[symbol] = { shares, averageCost }

  const trade = { id: randomUUID(), symbol, side, shares: quantity, price, time: Date.now(), note: note.trim() }
  const updatedAccount = {
    cash: account.cash + (side === 'buy' ? -value : value),
    holdings,
    trades: [trade, ...account.trades].slice(0, 30),
  }
  validateStoredAccount(updatedAccount)
  return { account: updatedAccount, trade }
}

export async function createPostgresStore(connectionString) {
  const pool = new Pool({
    connectionString,
    max: Number(process.env.PGPOOL_MAX || 10),
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
  })

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS tandem_paper_accounts (
        user_id TEXT PRIMARY KEY,
        account JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `)
    await pool.query('SELECT 1')
  } catch (error) {
    await pool.end()
    throw new Error(`Could not initialize PostgreSQL storage: ${error.message}`, { cause: error })
  }

  return {
    async check() {
      await pool.query('SELECT 1')
    },
    async getAccount(uid) {
      await pool.query(
        'INSERT INTO tandem_paper_accounts (user_id, account) VALUES ($1, $2::jsonb) ON CONFLICT (user_id) DO NOTHING',
        [uid, JSON.stringify(initialAccount())],
      )
      const { rows } = await pool.query(
        'SELECT account FROM tandem_paper_accounts WHERE user_id = $1',
        [uid],
      )
      if (!rows[0]) throw new Error('PostgreSQL paper account could not be loaded.')
      validateStoredAccount(rows[0].account)
      return rows[0].account
    },
    async updateAccount(uid, operation) {
      const client = await pool.connect()
      try {
        await client.query('BEGIN')
        await client.query(
          'INSERT INTO tandem_paper_accounts (user_id, account) VALUES ($1, $2::jsonb) ON CONFLICT (user_id) DO NOTHING',
          [uid, JSON.stringify(initialAccount())],
        )
        const { rows } = await client.query(
          'SELECT account FROM tandem_paper_accounts WHERE user_id = $1 FOR UPDATE',
          [uid],
        )
        if (!rows[0]) throw new Error('PostgreSQL paper account could not be loaded.')
        const { account, result } = await operation(rows[0].account)
        validateStoredAccount(account)
        await client.query(
          'UPDATE tandem_paper_accounts SET account = $2::jsonb, updated_at = NOW() WHERE user_id = $1',
          [uid, JSON.stringify(account)],
        )
        await client.query('COMMIT')
        return result
      } catch (error) {
        try {
          await client.query('ROLLBACK')
        } catch (rollbackError) {
          console.error('Could not roll back PostgreSQL account transaction:', rollbackError)
        }
        throw error
      } finally {
        client.release()
      }
    },
    close() {
      return pool.end()
    },
  }
}

async function proxyMarketData(request, response, url) {
  if (request.method !== 'GET') throw new HttpError(405, 'Market data only supports GET requests.')
  const match = url.pathname.match(/^\/api\/market\/chart\/([^/]+)$/)
  if (!match) throw new HttpError(404, 'Market data endpoint not found.')

  let symbol
  try {
    symbol = decodeURIComponent(match[1])
  } catch {
    throw new HttpError(400, 'Invalid market symbol.')
  }
  if (!ASSETS.has(symbol)) throw new HttpError(404, 'Market symbol not found.')

  const range = url.searchParams.get('range')
  const interval = url.searchParams.get('interval')
  if (!CHART_RANGES.has(range) || !CHART_INTERVALS.has(interval)) {
    throw new HttpError(400, 'Unsupported chart range or interval.')
  }

  const upstreamUrl = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`)
  upstreamUrl.searchParams.set('range', range)
  upstreamUrl.searchParams.set('interval', interval)
  let upstream
  try {
    upstream = await fetch(upstreamUrl, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(12000),
    })
  } catch (error) {
    console.error('Market data provider request failed:', error.message)
    throw new HttpError(502, 'Market data provider is unavailable. Try again shortly.')
  }

  response.writeHead(upstream.status, {
    'Content-Type': upstream.headers.get('content-type') || 'application/json; charset=utf-8',
  })
  response.end(await upstream.text())
}

async function createFirebaseVerifier() {
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.GOOGLE_CLOUD_PROJECT
  const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON
  if (!projectId && !serviceAccountJson && !process.env.GOOGLE_APPLICATION_CREDENTIALS) return null

  const { applicationDefault, cert, getApps, initializeApp } = await import('firebase-admin/app')
  const { getAuth } = await import('firebase-admin/auth')
  let credential
  if (serviceAccountJson) {
    let serviceAccount
    try {
      serviceAccount = JSON.parse(serviceAccountJson)
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must contain valid JSON.')
    }
    credential = cert(serviceAccount)
  } else {
    credential = applicationDefault()
  }
  const appName = 'tandem-auth'
  const app = getApps().find((candidate) => candidate.name === appName)
    || initializeApp({ credential, ...(projectId ? { projectId } : {}) }, appName)
  const auth = getAuth(app)
  return (token) => auth.verifyIdToken(token)
}

async function createApiHandler({
  dataDirectory = DATA_DIRECTORY,
  userDataFile = USER_DATA_FILE,
  verifyIdToken: injectedVerifier,
  database: injectedDatabase,
  disableDatabase = false,
} = {}) {
  if (!disableDatabase && process.env.REQUIRE_DATABASE === 'true' && !process.env.DATABASE_URL && !injectedDatabase) {
    throw new Error('DATABASE_URL is required when REQUIRE_DATABASE is enabled.')
  }
  let verifier = injectedVerifier
  let verifierInitialized = Boolean(injectedVerifier)
  if (process.env.REQUIRE_FIREBASE === 'true' && !injectedVerifier) {
    verifier = await createFirebaseVerifier()
    if (!verifier) {
      throw new Error('Firebase Admin credentials are required when REQUIRE_FIREBASE is enabled.')
    }
    verifierInitialized = true
  }
  const database = injectedDatabase || (!disableDatabase && process.env.DATABASE_URL
    ? await createPostgresStore(process.env.DATABASE_URL)
    : null)
  const accounts = new Map()
  const transactionQueues = new Map()
  let userQueue = Promise.resolve()
  const users = await loadUsers(userDataFile)
  const localAuthTokens = new Map(users.map((user) => [localLoginToken(user), user]))

  const isLoopbackRequest = (request) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress)

  const authenticate = async (request) => {
    const match = request.headers.authorization?.match(/^Bearer\s+(.+)$/i)
    if (!match) throw new HttpError(401, 'Sign in to access your paper-trading account.')
    if (isLoopbackRequest(request)) {
      const suppliedToken = Buffer.from(match[1])
      for (const [token, user] of localAuthTokens) {
        const expectedToken = Buffer.from(token)
        if (suppliedToken.length === expectedToken.length && timingSafeEqual(suppliedToken, expectedToken)) {
          return { uid: user.uid, name: user.name, email: user.email, username: user.username, isLocal: true }
        }
      }
    }
    if (!verifierInitialized) {
      verifier = await createFirebaseVerifier()
      verifierInitialized = true
    }
    if (!verifier) throw new HttpError(503, 'Authentication is not configured. Follow the Firebase setup guide in README.')
    let identity
    try {
      identity = await verifier(match[1])
    } catch {
      throw new HttpError(401, 'Your sign-in has expired. Sign in again to continue.')
    }
    if (typeof identity.uid !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(identity.uid)) {
      throw new HttpError(401, 'Your sign-in has expired. Sign in again to continue.')
    }
    if (identity.email && identity.email_verified !== true) {
      throw new HttpError(403, 'Verify your email address before accessing your paper-trading account.')
    }
    return identity
  }

  const accountFileForUser = (uid) => resolve(dataDirectory, `${uid}.json`)
  const getFileAccount = (uid) => {
    if (!accounts.has(uid)) {
      const account = loadAccount(accountFileForUser(uid)).then((loaded) => {
        accounts.set(uid, loaded)
        return loaded
      }, (error) => {
        accounts.delete(uid)
        throw error
      })
      accounts.set(uid, account)
    }
    return accounts.get(uid)
  }

  const getAccount = (uid) => database ? database.getAccount(uid) : getFileAccount(uid)

  const enqueueFileAccountOperation = (uid, operation) => {
    const previous = transactionQueues.get(uid) || Promise.resolve()
    const queuedOperation = previous.then(async () => {
      const { account, result } = await operation(await getFileAccount(uid))
      validateStoredAccount(account)
      await saveAccount(accountFileForUser(uid), account)
      accounts.set(uid, account)
      return result
    })
    transactionQueues.set(uid, queuedOperation.then(() => undefined, () => undefined))
    return queuedOperation
  }

  const enqueueAccountOperation = (uid, operation) => (
    database
      ? database.updateAccount(uid, operation)
      : enqueueFileAccountOperation(uid, operation)
  )

  const enqueueUserOperation = (operation) => {
    const queuedOperation = userQueue.then(operation)
    userQueue = queuedOperation.then(() => undefined, () => undefined)
    return queuedOperation
  }

  const enqueueOrder = (uid, order) => enqueueAccountOperation(uid, async (account) => {
    const result = await executeOrder(account, order)
    return { account: result.account, result }
  })

  const resetAccount = (uid) => enqueueAccountOperation(uid, async () => {
    const account = initialAccount()
    return { account, result: account }
  })

  const completeLesson = (uid, lessonId) => enqueueAccountOperation(uid, async (account) => {
    const updatedAccount = {
      ...account,
      lessonsCompleted: [...new Set([...(account.lessonsCompleted || []), lessonId])],
    }
    return { account: updatedAccount, result: updatedAccount.lessonsCompleted }
  })

  const updateWatchlist = (uid, watchlist) => enqueueAccountOperation(uid, async (account) => {
    const updatedAccount = { ...account, watchlist }
    return { account: updatedAccount, result: updatedAccount.watchlist }
  })

  const handler = async (request, response) => {
    const requestId = randomUUID()
    const startedAt = Date.now()
    let route = 'unknown'
    response.setHeader('X-Request-Id', requestId)
    try {
      const url = new URL(request.url || '/', 'http://localhost')
      route = url.pathname
      if (url.pathname.startsWith('/api/market/')) {
        await proxyMarketData(request, response, url)
        return
      }
      if (url.pathname === '/api/health') {
        if (request.method !== 'GET') throw new HttpError(405, 'Health endpoint only supports GET requests.')
        if (database) await database.check()
        sendJson(response, 200, { status: 'ok', mode: 'paper', storage: database ? 'postgres' : 'local-file' })
        return
      }
      if (url.pathname.startsWith('/api/auth/')) {
        if (request.method !== 'POST') throw new HttpError(405, 'Authentication endpoints only support POST requests.')
        if (!isLoopbackRequest(request)) throw new HttpError(403, 'Local username/password accounts are only available on this computer.')
        const body = await readRequestJson(request)
        if (!body || typeof body !== 'object' || Array.isArray(body)) {
          throw new HttpError(400, 'Request body must be a JSON object.')
        }
        if (url.pathname === '/api/auth/signup') {
          if (database) throw new HttpError(403, 'Hosted accounts must sign in with Firebase.')
          const { name, username, email = '', password } = body
          if (typeof name !== 'string' || name.trim().length < 2 || name.trim().length > 60) {
            throw new HttpError(400, 'Enter your name (2 to 60 characters).')
          }
          if (typeof username !== 'string' || !/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
            throw new HttpError(400, 'Username must be 3 to 24 letters, numbers, or underscores.')
          }
          if (typeof email !== 'string' || email.length > 254
            || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
            throw new HttpError(400, 'Enter a valid email address, or leave it blank.')
          }
          if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
            throw new HttpError(400, 'Password must be 8 to 128 characters.')
          }
          const session = await enqueueUserOperation(async () => {
            const normalizedUsername = username.toLowerCase()
            const normalizedEmail = email.trim().toLowerCase()
            if (users.some((user) => user.username.toLowerCase() === normalizedUsername
              || (normalizedEmail && user.email.toLowerCase() === normalizedEmail))) {
              throw new HttpError(409, 'That username or email already has an account. Sign in instead.')
            }
            const user = {
              uid: randomUUID(),
              name: name.trim(),
              username,
              email: normalizedEmail,
              ...hashPassword(password),
            }
            await saveUsers(userDataFile, [...users, user])
            users.push(user)
            localAuthTokens.set(localLoginToken(user), user)
            return { token: localLoginToken(user), user: publicUser(user) }
          })
          sendJson(response, 201, session)
          return
        }
        if (url.pathname === '/api/auth/login') {
          if (database) throw new HttpError(403, 'Hosted accounts must sign in with Firebase.')
          const { identifier, password } = body
          if (typeof identifier !== 'string' || identifier.trim().length < 3
            || typeof password !== 'string' || password.length > 128) {
            throw new HttpError(400, 'Enter your username/email and password.')
          }
          const normalizedIdentifier = identifier.trim().toLowerCase()
          const user = users.find((candidate) => candidate.username.toLowerCase() === normalizedIdentifier
            || (candidate.email && candidate.email === normalizedIdentifier))
          if (!user) {
            hashPassword(password, 'tandem-unknown-user-dummy-salt')
            throw new HttpError(401, 'Username/email or password is incorrect.')
          }
          const actualHash = Buffer.from(hashPassword(password, user.salt).passwordHash, 'hex')
          const expectedHash = Buffer.from(user.passwordHash, 'hex')
          if (actualHash.length !== expectedHash.length || !timingSafeEqual(actualHash, expectedHash)) {
            throw new HttpError(401, 'Username/email or password is incorrect.')
          }
          sendJson(response, 200, { token: localLoginToken(user), user: publicUser(user) })
          return
        }
        throw new HttpError(404, 'Authentication endpoint not found.')
      }
      if (url.pathname === '/api/account') {
        if (request.method !== 'GET') throw new HttpError(405, 'Account endpoint only supports GET requests.')
        const identity = await authenticate(request)
        sendJson(response, 200, await getAccount(identity.uid))
        return
      }
      if (url.pathname === '/api/account/reset') {
        if (request.method !== 'POST') throw new HttpError(405, 'Account reset only supports POST requests.')
        const identity = await authenticate(request)
        const account = await resetAccount(identity.uid)
        sendJson(response, 200, account)
        return
      }
      if (url.pathname === '/api/lessons') {
        const identity = await authenticate(request)
        if (request.method === 'GET') {
          const account = await getAccount(identity.uid)
          sendJson(response, 200, { completed: account.lessonsCompleted || [] })
          return
        }
        if (request.method !== 'POST') throw new HttpError(405, 'Lessons endpoint supports GET and POST requests.')
        const { lessonId } = await readRequestJson(request)
        if (typeof lessonId !== 'string' || !/^[a-z0-9-]{1,64}$/.test(lessonId)) {
          throw new HttpError(400, 'Lesson ID is invalid.')
        }
        sendJson(response, 200, { completed: await completeLesson(identity.uid, lessonId) })
        return
      }
      if (url.pathname === '/api/watchlist') {
        const identity = await authenticate(request)
        if (request.method === 'GET') {
          const account = await getAccount(identity.uid)
          sendJson(response, 200, { symbols: account.watchlist ?? DEFAULT_WATCHLIST })
          return
        }
        if (request.method !== 'PUT') throw new HttpError(405, 'Watchlist endpoint supports GET and PUT requests.')
        const body = await readRequestJson(request)
        if (!body || typeof body !== 'object' || Array.isArray(body)
          || !Array.isArray(body.symbols) || body.symbols.length > ASSETS.size
          || new Set(body.symbols).size !== body.symbols.length
          || body.symbols.some((symbol) => typeof symbol !== 'string' || !ASSETS.has(symbol))) {
          throw new HttpError(400, 'Choose up to 7 unique supported market assets.')
        }
        sendJson(response, 200, { symbols: await updateWatchlist(identity.uid, body.symbols) })
        return
      }
      if (url.pathname === '/api/orders') {
        if (request.method !== 'POST') throw new HttpError(405, 'Orders endpoint only supports POST requests.')
        const identity = await authenticate(request)
        const order = await readRequestJson(request)
        const result = await enqueueOrder(identity.uid, order)
        sendJson(response, 201, result)
        return
      }
      throw new HttpError(404, 'API endpoint not found.')
    } catch (error) {
      if (!(error instanceof HttpError)) {
        console.error(JSON.stringify({
          level: 'error',
          event: 'api.request.failed',
          requestId,
          method: request.method,
          error: error.message,
        }))
      }
      if (!response.headersSent) {
        sendJson(response, error instanceof HttpError ? error.status : 500, {
          error: error instanceof HttpError ? error.message : 'The trading backend could not complete the request.',
          requestId,
        })
      } else {
        response.destroy(error)
      }
    } finally {
      console.log(JSON.stringify({
        level: 'info',
        event: 'api.request.completed',
        requestId,
        method: request.method,
        route,
        statusCode: response.statusCode,
        durationMs: Date.now() - startedAt,
      }))
    }
  }
  handler.close = () => database?.close()
  return handler
}

export async function createTradingApiServer(options = {}) {
  const handler = await createApiHandler(options)
  const app = createExpressApp(handler)
  app.use((request, response) => {
    request.url = request.originalUrl
    handler(request, response)
  })
  return configureHttpServer(createServer(app))
}

function createExpressApp(apiHandler) {
  const app = express()
  app.disable('x-powered-by')
  app.use((request, response, next) => {
    setSecurityHeaders(response)
    next()
  })
  app.use('/api', (request, response) => {
    request.url = request.originalUrl
    apiHandler(request, response)
  })
  return app
}

function contentType(path) {
  return ({
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.ico': 'image/x-icon',
    '.js': 'text/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
  })[extname(path)] || 'application/octet-stream'
}

async function serveBuiltApp(request, response) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    sendJson(response, 405, { error: 'This endpoint only supports GET requests.' })
    return
  }

  let pathname
  try {
    pathname = decodeURIComponent(new URL(request.url || '/', 'http://localhost').pathname)
  } catch {
    sendJson(response, 400, { error: 'Invalid request path.' })
    return
  }
  const requestedPath = pathname === '/' ? '/index.html' : pathname
  let filePath = resolve(DIST_DIRECTORY, `.${requestedPath}`)
  if (filePath !== DIST_DIRECTORY && !filePath.startsWith(`${DIST_DIRECTORY}${sep}`)) {
    sendJson(response, 404, { error: 'File not found.' })
    return
  }

  try {
    const body = await readFile(filePath)
    response.writeHead(200, { 'Content-Type': contentType(filePath) })
    response.end(request.method === 'HEAD' ? undefined : body)
  } catch (error) {
    if (error.code === 'ENOENT' && !extname(pathname)) {
      filePath = resolve(DIST_DIRECTORY, 'index.html')
      try {
        const body = await readFile(filePath)
        response.writeHead(200, { 'Content-Type': contentType(filePath) })
        response.end(request.method === 'HEAD' ? undefined : body)
        return
      } catch (indexError) {
        console.error('Built application is unavailable:', indexError)
        sendJson(response, 503, { error: 'Build the app before starting the production server.' })
        return
      }
    }
    if (error.code !== 'ENOENT') console.error('Static file request failed:', error)
    sendJson(response, error.code === 'ENOENT' ? 404 : 500, { error: 'File could not be served.' })
  }
}

async function startServer() {
  const isDev = process.argv[2] === 'dev'
  const handleApi = await createApiHandler()
  let vite
  if (isDev) {
    const { createServer: createViteServer } = await import('vite')
    vite = await createViteServer({ server: { middlewareMode: true }, appType: 'spa' })
  }

  const app = createExpressApp(handleApi)
  if (vite) app.use(vite.middlewares)
  app.use((request, response) => {
    request.url = request.originalUrl
    serveBuiltApp(request, response)
  })
  const server = configureHttpServer(createServer(app))

  const port = Number(process.env.PORT || 5173)
  const host = process.env.HOST || (process.env.NODE_ENV === 'production' ? '0.0.0.0' : '127.0.0.1')
  server.listen(port, host, () => {
    console.log(`Tech Nifty ${isDev ? 'development' : 'paper-trading'} server running at http://${host}:${port}`)
  })

  const shutdown = async () => {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve())
    })
    if (vite) await vite.close()
    await handleApi.close()
  }
  process.once('SIGINT', shutdown)
  process.once('SIGTERM', shutdown)
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  startServer().catch((error) => {
    console.error('Could not start the Tandem server:', error)
    process.exitCode = 1
  })
}
