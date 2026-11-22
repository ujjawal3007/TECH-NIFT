 import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { createPostgresStore, createTradingApiServer } from './server.js'
import { Pool } from 'pg'

async function withApi(run) {
  const directory = await mkdtemp(join(tmpdir(), 'tandem-paper-api-'))
  const options = {
    dataDirectory: directory,
    userDataFile: join(directory, 'users.json'),
    disableDatabase: true,
    verifyIdToken: async (token) => {
      if (token === 'unverified-trader') {
        return { uid: 'unverified-trader', email: 'unverified@example.com', email_verified: false }
      }
      if (!['trader-one', 'trader-two'].includes(token)) throw new Error('Invalid test token.')
      return { uid: token }
    },
  }
  let server
  try {
    server = await createTradingApiServer(options)
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    await run(`http://127.0.0.1:${server.address().port}`, options)
  } finally {
    if (server?.listening) await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    await rm(directory, { recursive: true, force: true })
  }
}

async function getAccount(baseUrl, token = 'trader-one') {
  return fetch(`${baseUrl}/api/account`, { headers: { Authorization: `Bearer ${token}` } })
}

async function postOrder(baseUrl, order, token = 'trader-one') {
  return fetch(`${baseUrl}/api/orders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(order),
  })
}

test('requires authentication and isolates, persists, and validates each trader account', async () => {
  await withApi(async (baseUrl, options) => {
    const unauthenticated = await fetch(`${baseUrl}/api/account`)
    assert.equal(unauthenticated.status, 401)
    assert.equal((await unauthenticated.json()).requestId, unauthenticated.headers.get('x-request-id'))
    const unverifiedEmail = await fetch(`${baseUrl}/api/account`, {
      headers: { Authorization: 'Bearer unverified-trader' },
    })
    assert.equal(unverifiedEmail.status, 403)
    assert.match((await unverifiedEmail.json()).error, /verify your email address/i)
    const initial = await (await getAccount(baseUrl)).json()
    assert.equal(initial.cash, 1_000_000)
    assert.deepEqual(initial.holdings, {})

    const bought = await postOrder(baseUrl, { symbol: 'RELIANCE.NS', side: 'buy', quantity: 2, price: 100 })
    assert.equal(bought.status, 201)
    assert.equal((await bought.json()).account.cash, 999_800)

    const sold = await postOrder(baseUrl, { symbol: 'RELIANCE.NS', side: 'sell', quantity: 1, price: 110 })
    assert.equal(sold.status, 201)
    assert.equal((await sold.json()).account.holdings['RELIANCE.NS'].shares, 1)

    const overSell = await postOrder(baseUrl, { symbol: 'RELIANCE.NS', side: 'sell', quantity: 2, price: 110 })
    assert.equal(overSell.status, 400)
    assert.match((await overSell.json()).error, /only hold 1 shares/)

    const indexOrder = await postOrder(baseUrl, { symbol: '^NSEI', side: 'buy', quantity: 1, price: 25000 })
    assert.equal(indexOrder.status, 400)

    const concurrentOrders = await Promise.all([
      postOrder(baseUrl, { symbol: 'TCS.NS', side: 'buy', quantity: 6000, price: 100 }),
      postOrder(baseUrl, { symbol: 'INFY.NS', side: 'buy', quantity: 6000, price: 100 }),
    ])
    assert.deepEqual(concurrentOrders.map((response) => response.status).sort(), [201, 400])

    const secondUserAccount = await (await getAccount(baseUrl, 'trader-two')).json()
    assert.equal(secondUserAccount.cash, 1_000_000)
    assert.deepEqual(secondUserAccount.holdings, {})

    const restartedServer = await createTradingApiServer(options)
    await new Promise((resolve, reject) => {
      restartedServer.once('error', reject)
      restartedServer.listen(0, '127.0.0.1', resolve)
    })
    try {
      const reopenedAccount = await (await getAccount(`http://127.0.0.1:${restartedServer.address().port}`)).json()
      assert.equal(reopenedAccount.cash, 399_910)
      assert.equal(reopenedAccount.holdings['RELIANCE.NS'].shares, 1)
      assert.equal(Object.keys(reopenedAccount.holdings).length, 2)
    } finally {
      await new Promise((resolve, reject) => restartedServer.close((error) => error ? reject(error) : resolve()))
    }
  })
})

test('applies bounded HTTP timeouts and header limits', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'tandem-http-limits-'))
  try {
    const server = await createTradingApiServer({
      dataDirectory: directory,
      userDataFile: join(directory, 'users.json'),
      disableDatabase: true,
    })
    assert.equal(server.headersTimeout, 10_000)
    assert.equal(server.requestTimeout, 30_000)
    assert.equal(server.keepAliveTimeout, 5_000)
    assert.equal(server.maxHeadersCount, 100)
    assert.equal(server.maxRequestsPerSocket, 1_000)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('rejects invalid quantities and preserves account state after a rejected order', async () => {
  await withApi(async (baseUrl) => {
    const invalidToken = await getAccount(baseUrl, 'not-a-valid-token')
    assert.equal(invalidToken.status, 401)

    const invalid = await postOrder(baseUrl, { symbol: 'TCS.NS', side: 'buy', quantity: -1, price: 100 })
    assert.equal(invalid.status, 400)
    assert.match((await invalid.json()).error, /positive number/)

    const account = await (await getAccount(baseUrl)).json()
    assert.equal(account.cash, 1_000_000)
    assert.deepEqual(account.trades, [])
  })
})

test('uses shared transactional storage for hosted paper accounts', async () => {
  const hostedUserId = `hosted-${randomUUID()}`
  const accounts = new Map()
  let queue = Promise.resolve()
  const memoryDatabase = {
    async check() {},
    async getAccount(uid) {
      return accounts.get(uid) || {
        cash: 1_000_000,
        holdings: {},
        trades: [],
        lessonsCompleted: [],
        watchlist: ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'ICICIBANK.NS'],
      }
    },
    updateAccount(uid, operation) {
      const update = queue.then(async () => {
        const current = await this.getAccount(uid)
        const { account, result } = await operation(current)
        accounts.set(uid, account)
        return result
      })
      queue = update.then(() => undefined, () => undefined)
      return update
    },
  }
  const database = process.env.DATABASE_URL
    ? await createPostgresStore(process.env.DATABASE_URL)
    : memoryDatabase
  const options = {
    database,
    verifyIdToken: async () => ({ uid: hostedUserId }),
  }
  const server = await createTradingApiServer(options)
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const baseUrl = `http://127.0.0.1:${server.address().port}`
    const headers = { Authorization: 'Bearer hosted-trader' }
    const health = await (await fetch(`${baseUrl}/api/health`)).json()
    assert.deepEqual(health, { status: 'ok', mode: 'paper', storage: 'postgres' })
    const healthResponse = await fetch(`${baseUrl}/api/health`)
    assert.ok(healthResponse.headers.get('x-request-id'))
    assert.equal(healthResponse.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(healthResponse.headers.get('x-frame-options'), 'DENY')
    assert.equal(healthResponse.headers.get('x-powered-by'), null)

    const localSignup = await fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Hosted Trader',
        username: 'hosted_user',
        password: 'PracticePass123',
      }),
    })
    assert.equal(localSignup.status, 403)

    const orders = await Promise.all([
      postOrder(baseUrl, { symbol: 'TCS.NS', side: 'buy', quantity: 6000, price: 100 }, 'hosted-trader'),
      postOrder(baseUrl, { symbol: 'INFY.NS', side: 'buy', quantity: 6000, price: 100 }, 'hosted-trader'),
    ])
    assert.deepEqual(orders.map((response) => response.status).sort(), [201, 400])
    const account = await (await fetch(`${baseUrl}/api/account`, { headers })).json()
    assert.equal(account.cash, 400_000)
    assert.equal(Object.keys(account.holdings).length, 1)
  } finally {
    if (server.listening) {
      await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    }
    await database.close?.()
    if (process.env.DATABASE_URL) {
      const cleanupPool = new Pool({ connectionString: process.env.DATABASE_URL })
      try {
        await cleanupPool.query('DELETE FROM tandem_paper_accounts WHERE user_id = $1', [hostedUserId])
      } finally {
        await cleanupPool.end()
      }
    }
  }
})

test('requires local username/password signup and login before isolated paper trading', async () => {
  await withApi(async (baseUrl, serverOptions) => {
    const signup = async (username, email = '') => fetch(`${baseUrl}/api/auth/signup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: `${username} Trader`, username, email, password: 'PracticePass123' }),
    })
    assert.equal((await fetch(`${baseUrl}/api/account`)).status, 401)
    assert.equal((await fetch(`${baseUrl}/api/demo-session`, { method: 'POST' })).status, 404)
    assert.equal((await signup('ab', 'ab@example.com')).status, 400)
    assert.equal((await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'notregistered', password: 'wrong-password' }),
    })).status, 401)
    const concurrentRegistrations = await Promise.all([signup('parallel_user'), signup('parallel_user')])
    assert.deepEqual(concurrentRegistrations.map((response) => response.status).sort(), [201, 409])

    const signupResponse = await signup('trader_one', 'one@example.com')
    assert.equal(signupResponse.status, 201)
    const firstSession = await signupResponse.json()
    assert.equal(firstSession.user.username, 'trader_one')
    assert.equal((await signup('TRADER_ONE', 'other@example.com')).status, 409)
    const storedUsers = await readFile(serverOptions.userDataFile, 'utf8')
    assert.equal(storedUsers.includes('PracticePass123'), false)

    const wrongPassword = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'TRADER_ONE', password: 'IncorrectPass123' }),
    })
    assert.equal(wrongPassword.status, 401)

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier: 'ONE@example.com', password: 'PracticePass123' }),
    })
    assert.equal(login.status, 200)
    const { token, user } = await login.json()
    assert.equal(user.displayName, 'trader_one Trader')
    assert.equal(token, firstSession.token)

    const options = { headers: { Authorization: `Bearer ${token}` } }
    const newAccount = await (await fetch(`${baseUrl}/api/account`, options)).json()
    assert.equal(newAccount.cash, 1_000_000)
    const defaultWatchlist = await (await fetch(`${baseUrl}/api/watchlist`, options)).json()
    assert.deepEqual(defaultWatchlist.symbols, ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'ICICIBANK.NS'])
    const watchlistUpdate = await fetch(`${baseUrl}/api/watchlist`, {
      method: 'PUT',
      headers: { ...options.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbols: ['ITC.NS', 'SBIN.NS', '^NSEI'] }),
    })
    assert.deepEqual(await watchlistUpdate.json(), { symbols: ['ITC.NS', 'SBIN.NS', '^NSEI'] })
    const duplicateWatchlist = await fetch(`${baseUrl}/api/watchlist`, {
      method: 'PUT',
      headers: { ...options.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbols: ['ITC.NS', 'ITC.NS'] }),
    })
    assert.equal(duplicateWatchlist.status, 400)

    const additionalStockOrder = await postOrder(baseUrl, {
      symbol: 'SBIN.NS',
      side: 'buy',
      quantity: 1,
      price: 100,
    }, firstSession.token)
    assert.equal(additionalStockOrder.status, 201)

    const order = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { ...options.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: 'INFY.NS',
        side: 'buy',
        quantity: 2,
        price: 1500,
        note: 'Practicing a small position size.',
      }),
    })
    assert.equal(order.status, 201)
    const boughtAccount = (await order.json()).account
    assert.equal(boughtAccount.cash, 996_900)
    assert.equal(boughtAccount.trades[0].note, 'Practicing a small position size.')

    const lesson = await fetch(`${baseUrl}/api/lessons`, {
      method: 'POST',
      headers: { ...options.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ lessonId: 'risk-management' }),
    })
    assert.deepEqual(await lesson.json(), { completed: ['risk-management'] })

    const reset = await fetch(`${baseUrl}/api/account/reset`, { method: 'POST', ...options })
    const resetAccount = await reset.json()
    assert.equal(reset.status, 200)
    assert.equal(resetAccount.cash, 1_000_000)
    assert.deepEqual(resetAccount.holdings, {})
    assert.deepEqual(resetAccount.trades, [])
    assert.deepEqual(resetAccount.lessonsCompleted, [])
    assert.deepEqual(resetAccount.watchlist, ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'ICICIBANK.NS'])

    const secondSignup = await signup('trader_two', 'two@example.com')
    assert.equal(secondSignup.status, 201)
    const secondToken = (await secondSignup.json()).token
    const isolatedAccount = await fetch(`${baseUrl}/api/account`, {
      headers: { Authorization: `Bearer ${secondToken}` },
    })
    assert.equal((await isolatedAccount.json()).cash, 1_000_000)
    const isolatedWatchlist = await fetch(`${baseUrl}/api/watchlist`, {
      headers: { Authorization: `Bearer ${secondToken}` },
    })
    assert.deepEqual((await isolatedWatchlist.json()).symbols, ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'ICICIBANK.NS'])
    await fetch(`${baseUrl}/api/watchlist`, {
      method: 'PUT',
      headers: { ...options.headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbols: ['ITC.NS', '^NSEI'] }),
    })

    const restartedServer = await createTradingApiServer(serverOptions)
    await new Promise((resolve, reject) => {
      restartedServer.once('error', reject)
      restartedServer.listen(0, '127.0.0.1', resolve)
    })
    try {
      const recoveredAccount = await fetch(
        `http://127.0.0.1:${restartedServer.address().port}/api/account`,
        options,
      )
      assert.equal((await recoveredAccount.json()).cash, 1_000_000)
      const recoveredWatchlist = await fetch(
        `http://127.0.0.1:${restartedServer.address().port}/api/watchlist`,
        options,
      )
      assert.deepEqual((await recoveredWatchlist.json()).symbols, ['ITC.NS', '^NSEI'])
    } finally {
      await new Promise((resolve, reject) => restartedServer.close((error) => error ? reject(error) : resolve()))
    }
  })
})
