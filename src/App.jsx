import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signOut,
  updateProfile,
} from '@firebase/auth'
import { firebaseAuth, firebaseConfigured, googleProvider, RecaptchaVerifier } from './firebase.js'
import './App.css'

const MARKET_ASSETS = [
  { symbol: 'RELIANCE.NS', ticker: 'RELIANCE', name: 'Reliance Industries', exchange: 'NSE', type: 'Energy' },
  { symbol: 'TCS.NS', ticker: 'TCS', name: 'Tata Consultancy Services', exchange: 'NSE', type: 'Technology' },
  { symbol: 'HDFCBANK.NS', ticker: 'HDFCBANK', name: 'HDFC Bank', exchange: 'NSE', type: 'Banking' },
  { symbol: 'INFY.NS', ticker: 'INFY', name: 'Infosys', exchange: 'NSE', type: 'Technology' },
  { symbol: 'ICICIBANK.NS', ticker: 'ICICIBANK', name: 'ICICI Bank', exchange: 'NSE', type: 'Banking' },
  { symbol: 'ITC.NS', ticker: 'ITC', name: 'ITC Limited', exchange: 'NSE', type: 'Consumer' },
  { symbol: 'SBIN.NS', ticker: 'SBIN', name: 'State Bank of India', exchange: 'NSE', type: 'Banking' },
  { symbol: 'AXISBANK.NS', ticker: 'AXISBANK', name: 'Axis Bank', exchange: 'NSE', type: 'Banking' },
  { symbol: 'KOTAKBANK.NS', ticker: 'KOTAKBANK', name: 'Kotak Mahindra Bank', exchange: 'NSE', type: 'Banking' },
  { symbol: 'LT.NS', ticker: 'LT', name: 'Larsen & Toubro', exchange: 'NSE', type: 'Industrials' },
  { symbol: 'HINDUNILVR.NS', ticker: 'HINDUNILVR', name: 'Hindustan Unilever', exchange: 'NSE', type: 'Consumer' },
  { symbol: 'BHARTIARTL.NS', ticker: 'BHARTIARTL', name: 'Bharti Airtel', exchange: 'NSE', type: 'Telecom' },
  { symbol: 'SUNPHARMA.NS', ticker: 'SUNPHARMA', name: 'Sun Pharmaceutical', exchange: 'NSE', type: 'Healthcare' },
  { symbol: 'WIPRO.NS', ticker: 'WIPRO', name: 'Wipro', exchange: 'NSE', type: 'Technology' },
  { symbol: '^NSEI', ticker: 'NIFTY 50', name: 'NIFTY 50', exchange: 'NSE', type: 'Index' },
]

const DEFAULT_WATCHLIST = ['RELIANCE.NS', 'TCS.NS', 'HDFCBANK.NS', 'INFY.NS', 'ICICIBANK.NS']
const STARTING_CASH = 1000000
const RANGE_OPTIONS = {
  '1D': { range: '1d', interval: '5m' },
  '1W': { range: '5d', interval: '15m' },
  '1M': { range: '1mo', interval: '1d' },
  '1Y': { range: '1y', interval: '1wk' },
}
const LEARNING_LESSONS = [
  {
    id: 'paper-trading',
    number: '01',
    title: 'Paper trading kaise kaam karti hai?',
    summary: 'Virtual cash se real market prices par practice karein.',
    detail: 'Buy aur sell orders sirf aapke virtual account ko update karte hain. Koi broker connected nahi hai aur koi real paisa transfer nahi hota. Har practice account ₹10,00,000 se start hota hai.',
    takeaway: 'Pehle process seekhein; virtual profit real profit nahi hota.',
  },
  {
    id: 'order-types',
    number: '02',
    title: 'Buy, sell aur quantity',
    summary: 'Order confirm karne se pehle cost aur available shares check karein.',
    detail: 'Buy order cash ko kam karta hai aur shares jodta hai. Sell order sirf aapke existing shares bech sakta hai. Quantity aur estimated total confirm karein; indices jaise NIFTY ko trade nahi kiya ja sakta.',
    takeaway: 'Order se pehle ticker, side, shares aur total dobara dekhein.',
  },
  {
    id: 'risk-management',
    number: '03',
    title: 'Risk ko chhota rakhein',
    summary: 'Har trade ko apne total practice account ke context mein dekhein.',
    detail: 'Ek hi stock mein bahut zyada cash lagane se portfolio us company par depend karta hai. Diversify karein, apni entry ka reason likhein, aur pehle tay karein ki galat hone par kya karenge.',
    takeaway: 'Profit se pehle capital protect karna seekhein.',
  },
  {
    id: 'portfolio-and-journal',
    number: '04',
    title: 'Portfolio, P&L aur trading journal',
    summary: 'Average cost, market value aur apne decisions ka review karein.',
    detail: 'Portfolio ka unrealized P&L average buy cost ke muqable current market price par based hai. Har order ka note journal mein likhein: setup kya tha, kya expect kiya, aur trade se kya seekha.',
    takeaway: 'Har trade ke baad review—strategy ko improve karne ka seedha tareeka.',
  },
]

function formatPrice(value, digits = 2) {
  if (!Number.isFinite(value)) return '—'
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(value)
}

function formatMarketPrice(value, symbol, digits = 2) {
  if (symbol === '^NSEI') {
    if (!Number.isFinite(value)) return '—'
    return new Intl.NumberFormat('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(value)
  }
  return formatPrice(value, digits)
}

function formatCompact(value) {
  if (!Number.isFinite(value)) return '—'
  return new Intl.NumberFormat('en-IN', { notation: 'compact', maximumFractionDigits: 1 }).format(value)
}

function formatTime(timestamp) {
  if (!timestamp) return '—'
  return new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit' }).format(timestamp)
}

function getAsset(symbol) {
  return MARKET_ASSETS.find((asset) => asset.symbol === symbol) || MARKET_ASSETS[0]
}

function analyzeChart(points) {
  const closes = points.map((point) => point.value).filter(Number.isFinite)
  if (closes.length < 2) return null

  const current = closes.at(-1)
  const smaWindow = closes.slice(-20)
  const sma20 = smaWindow.length === 20
    ? smaWindow.reduce((total, close) => total + close, 0) / smaWindow.length
    : null
  const rsiWindow = closes.slice(-15)
  let rsi = null
  if (rsiWindow.length === 15) {
    const changes = rsiWindow.slice(1).map((close, index) => close - rsiWindow[index])
    const averageGain = changes.reduce((total, change) => total + Math.max(change, 0), 0) / changes.length
    const averageLoss = changes.reduce((total, change) => total + Math.max(-change, 0), 0) / changes.length
    rsi = averageLoss === 0 ? (averageGain === 0 ? 50 : 100) : 100 - (100 / (1 + averageGain / averageLoss))
  }

  const momentumStart = closes.at(-6)
  const momentum = Number.isFinite(momentumStart) && momentumStart !== 0
    ? ((current - momentumStart) / momentumStart) * 100
    : null
  const recentVolumes = points.slice(-5).map((point) => point.volume).filter((volume) => Number.isFinite(volume) && volume > 0)
  const previousVolumes = points.slice(-10, -5).map((point) => point.volume).filter((volume) => Number.isFinite(volume) && volume > 0)
  const recentVolume = recentVolumes.length
    ? recentVolumes.reduce((total, volume) => total + volume, 0) / recentVolumes.length
    : null
  const previousVolume = previousVolumes.length
    ? previousVolumes.reduce((total, volume) => total + volume, 0) / previousVolumes.length
    : null
  const volumeChange = previousVolume ? ((recentVolume - previousVolume) / previousVolume) * 100 : null

  return {
    sma20,
    smaDistance: sma20 ? ((current - sma20) / sma20) * 100 : null,
    rsi,
    momentum,
    volumeChange,
  }
}

async function requestChart(symbol, range, interval) {
  const query = new URLSearchParams({ range, interval })
  const response = await fetch(
    `/api/market/chart/${encodeURIComponent(symbol)}?${query}`,
    { signal: AbortSignal.timeout(12000) },
  )
  if (!response.ok) throw new Error(`Market data request failed (${response.status})`)
  const payload = await response.json()
  const result = payload.chart?.result?.[0]
  if (!result) throw new Error(payload.chart?.error?.description || 'No market data available for this symbol.')

  const timestamps = result.timestamp || []
  const quote = result.indicators?.quote?.[0] || {}
  const closes = quote.close || []
  const points = timestamps
    .map((timestamp, index) => ({
      time: timestamp * 1000,
      open: quote.open?.[index],
      high: quote.high?.[index],
      low: quote.low?.[index],
      close: closes[index],
      value: closes[index],
      volume: quote.volume?.[index] || 0,
    }))
    .filter((point) => Number.isFinite(point.value))

  return {
    price: result.meta.regularMarketPrice ?? points.at(-1)?.value,
    previousClose: result.meta.chartPreviousClose ?? result.meta.previousClose,
    points,
    volume: result.meta.regularMarketVolume ?? quote.volume?.at(-1) ?? null,
    dayOpen: result.meta.regularMarketOpen,
    dayHigh: result.meta.regularMarketDayHigh,
    dayLow: result.meta.regularMarketDayLow,
    currency: result.meta.currency || 'INR',
    updatedAt: (result.meta.regularMarketTime || timestamps.at(-1)) * 1000,
  }
}

async function requestApi(path, options = {}, idToken) {
  const response = await fetch(path, {
    ...options,
    headers: {
      ...options.headers,
      ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
    },
    signal: AbortSignal.timeout(12000),
  })
  let payload
  try {
    payload = await response.json()
  } catch {
    throw new Error('The trading backend returned an invalid response.')
  }
  if (!response.ok) throw new Error(payload.error || `Trading backend request failed (${response.status})`)
  return payload
}

function Icon({ name, size = 18 }) {
  const paths = {
    grid: <><rect x="3" y="3" width="7" height="7" rx="1" /><rect x="14" y="3" width="7" height="7" rx="1" /><rect x="3" y="14" width="7" height="7" rx="1" /><rect x="14" y="14" width="7" height="7" rx="1" /></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16" /></>,
    chart: <><path d="M3 3v18h18" /><path d="m7 14 4-4 4 3 6-7" /></>,
    wallet: <><rect x="3" y="5" width="18" height="15" rx="2" /><path d="M3 9h18M16 14h.01" /><path d="M6 5V3h12v2" /></>,
    activity: <><path d="M3 12h4l3-8 4 16 3-8h4" /></>,
    book: <><path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5z" /><path d="M4 5.5v12A2.5 2.5 0 0 1 6.5 15H20M8 7h8M8 10h6" /></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8" /><path d="m16 16 4.5 4.5" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" /><path d="M10 21h4" /></>,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    arrow: <><path d="M7 17 17 7M7 7h10v10" /></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5" /><path d="M5.6 9a7 7 0 0 1 11.6-2L20 12M4 12l2.8 5a7 7 0 0 0 11.6-2" /></>,
    chevron: <path d="m9 18 6-6-6-6" />,
    close: <><path d="m18 6-12 12M6 6l12 12" /></>,
  }
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {paths[name]}
    </svg>
  )
}

function BrandMark() {
  return <span className="brand-mark" aria-hidden="true"><span /><span /><span /></span>
}

function authErrorMessage(error) {
  const messages = {
    'auth/email-already-in-use': 'An account already exists for this email. Try signing in instead.',
    'auth/invalid-credential': 'Email or password is incorrect.',
    'auth/invalid-email': 'Enter a valid email address.',
    'auth/invalid-phone-number': 'Enter a valid phone number with country code, such as +91.',
    'auth/popup-closed-by-user': 'The Google sign-in window was closed before completion.',
    'auth/too-many-requests': 'Too many attempts. Wait a little and try again.',
    'auth/weak-password': 'Use a password with at least 6 characters.',
    'auth/code-expired': 'That verification code expired. Request a new code.',
    'auth/invalid-verification-code': 'That verification code is incorrect.',
    'auth/operation-not-allowed': 'Enable this sign-in method in the Firebase console.',
  }
  return messages[error.code] || error.message || 'Sign-in could not be completed. Please try again.'
}

function AuthScreen({ onAuthenticated }) {
  const [mode, setMode] = useState('login')
  const [method, setMethod] = useState('email')
  const [name, setName] = useState('')
  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [phone, setPhone] = useState('')
  const [verificationCode, setVerificationCode] = useState('')
  const [confirmation, setConfirmation] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const recaptcha = useRef(null)

  const clearRecaptcha = () => {
    recaptcha.current?.clear()
    recaptcha.current = null
  }

  useEffect(() => () => clearRecaptcha(), [])

  const handleEmailSubmit = async (event) => {
    event.preventDefault()
    setMessage('')
    setBusy(true)
    try {
      if (!firebaseConfigured) {
        const session = await requestApi(`/api/auth/${mode === 'signup' ? 'signup' : 'login'}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(mode === 'signup'
            ? { name, username, email, password }
            : { identifier, password }),
        })
        onAuthenticated(session)
        return
      }
      if (mode === 'signup') {
        const credential = await createUserWithEmailAndPassword(firebaseAuth, email.trim(), password)
        if (name.trim()) await updateProfile(credential.user, { displayName: name.trim() })
        await sendEmailVerification(credential.user)
      } else {
        await signInWithEmailAndPassword(firebaseAuth, email.trim(), password)
      }
    } catch (error) {
      setMessage(authErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleGoogleSignIn = async () => {
    setMessage('')
    setBusy(true)
    try {
      await signInWithPopup(firebaseAuth, googleProvider)
    } catch (error) {
      setMessage(authErrorMessage(error))
      setBusy(false)
    }
  }

  const handleSendCode = async (event) => {
    event.preventDefault()
    setMessage('')
    const normalizedPhone = phone.replace(/[^\d+]/g, '')
    if (!/^\+[1-9]\d{7,14}$/.test(normalizedPhone)) {
      setMessage('Enter your phone number with country code, for example +919876543210.')
      return
    }
    setBusy(true)
    try {
      clearRecaptcha()
      recaptcha.current = new RecaptchaVerifier(firebaseAuth, 'phone-recaptcha', { size: 'invisible' })
      const result = await signInWithPhoneNumber(firebaseAuth, normalizedPhone, recaptcha.current)
      setConfirmation(result)
      setMessage('Verification code sent. Check your phone.')
    } catch (error) {
      setMessage(authErrorMessage(error))
      clearRecaptcha()
    } finally {
      setBusy(false)
    }
  }

  const handleVerifyCode = async (event) => {
    event.preventDefault()
    if (!confirmation) return
    setMessage('')
    setBusy(true)
    try {
      await confirmation.confirm(verificationCode.trim())
    } catch (error) {
      setMessage(authErrorMessage(error))
      setBusy(false)
    }
  }

  const handlePasswordReset = async () => {
    if (!email.trim()) {
      setMessage('Enter your email address first, then choose forgot password.')
      return
    }
    setMessage('')
    setBusy(true)
    try {
      await sendPasswordResetEmail(firebaseAuth, email.trim())
      setMessage('Password reset email sent. Check your inbox.')
    } catch (error) {
      setMessage(authErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <section className="auth-showcase" aria-label="Tech Nifty paper trading">
        <a className="auth-brand" href="#welcome"><BrandMark /><span>Tech Nifty</span></a>
        <div className="auth-showcase-copy">
          <span className="auth-kicker"><span /> PAPER TRADING STUDIO</span>
          <h1>Build your<br />market instincts.</h1>
          <p>Practice investing with a virtual ₹10,00,000 portfolio. Learn the market, test your strategy, and track every decision—without risking real money.</p>
          <div className="auth-market-card">
            <span className="auth-market-label">YOUR PRACTICE ACCOUNT</span>
            <strong>₹10,00,000</strong>
            <span><i /> Virtual funds · Real market data</span>
            <svg viewBox="0 0 440 90" preserveAspectRatio="none" role="img" aria-label="Decorative upward market chart">
              <defs><linearGradient id="auth-chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="#d8ef77" stopOpacity=".24" /><stop offset="1" stopColor="#d8ef77" stopOpacity="0" /></linearGradient></defs>
              <path d="M0 72 37 63 69 68 106 44 143 54 177 31 211 41 246 27 279 38 319 12 354 24 391 7 440 15V90H0Z" fill="url(#auth-chart-fill)" />
              <path d="m0 72 37-9 32 5 37-24 37 10 34-23 34 10 35-14 33 11 40-26 35 12 37-17 49 8" fill="none" stroke="#d8ef77" strokeWidth="2" />
            </svg>
          </div>
        </div>
        <p className="auth-showcase-foot">A safe space to learn. No real trades. No money at risk.</p>
      </section>

      <section className="auth-main">
        <div className="auth-card" id="welcome">
          <span className="auth-step">YOUR ACCOUNT · PAPER MODE</span>
          <h2>{confirmation ? 'Verify your number' : mode === 'signup' ? 'Create your account' : 'Welcome'}</h2>
          <p className="auth-subtitle">{confirmation ? `Enter the code we sent to ${phone}.` : mode === 'signup' ? 'Create a free account to start practicing.' : 'Sign in to continue to your trading workspace.'}</p>

          {!confirmation && (
            <div className="auth-methods" role="tablist" aria-label="Sign-in method">
              <button type="button" role="tab" aria-selected={method === 'email'} className={method === 'email' ? 'selected' : ''} onClick={() => { setMethod('email'); setMessage('') }}>{firebaseConfigured ? 'Email & password' : 'Username & password'}</button>
              {firebaseConfigured && <button type="button" role="tab" aria-selected={method === 'phone'} className={method === 'phone' ? 'selected' : ''} onClick={() => { setMethod('phone'); setMessage('') }}>Phone OTP</button>}
            </div>
          )}

          {confirmation ? (
            <form className="auth-form" onSubmit={handleVerifyCode}>
              <label htmlFor="verification-code">6-digit verification code</label>
              <input id="verification-code" autoComplete="one-time-code" inputMode="numeric" maxLength={6} required value={verificationCode} onChange={(event) => setVerificationCode(event.target.value)} placeholder="Enter SMS code" />
              <button className="auth-primary" type="submit" disabled={busy || !firebaseConfigured}>{busy ? 'Verifying…' : 'Verify & continue'}</button>
              <button className="auth-text-button" type="button" onClick={() => { setConfirmation(null); setVerificationCode(''); clearRecaptcha() }}>Use a different number</button>
            </form>
          ) : method === 'phone' ? (
            <form className="auth-form" onSubmit={handleSendCode}>
              <label htmlFor="phone-number">Phone number</label>
              <input id="phone-number" type="tel" autoComplete="tel" required value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="+919876543210" />
              <div id="phone-recaptcha" />
              <button className="auth-primary" type="submit" disabled={busy || !firebaseConfigured}>{busy ? 'Sending code…' : 'Send verification code'}</button>
            </form>
          ) : (
            <form className="auth-form" onSubmit={handleEmailSubmit}>
              {mode === 'signup' && <>
                <label htmlFor="full-name">Your name</label>
                <input id="full-name" autoComplete="name" required minLength={2} value={name} onChange={(event) => setName(event.target.value)} placeholder="How should we address you?" />
                {!firebaseConfigured && <>
                  <label htmlFor="auth-username">Choose a username</label>
                  <input id="auth-username" autoComplete="username" required minLength={3} maxLength={24} pattern="[A-Za-z0-9_]+" value={username} onChange={(event) => setUsername(event.target.value)} placeholder="3–24 letters, numbers, or _" />
                </>}
              </>}
              {mode === 'signup' && !firebaseConfigured ? (
                <>
                  <label htmlFor="auth-email">Email address <span className="auth-optional">Optional</span></label>
                  <input id="auth-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" />
                </>
              ) : (
                <>
                  <label htmlFor={mode === 'signup' || firebaseConfigured ? 'auth-email' : 'auth-identifier'}>{mode === 'signup' || firebaseConfigured ? 'Email address' : 'Username or email'}</label>
                  <input id={mode === 'signup' || firebaseConfigured ? 'auth-email' : 'auth-identifier'} type={mode === 'signup' || firebaseConfigured ? 'email' : 'text'} autoComplete={mode === 'signup' || firebaseConfigured ? 'email' : 'username'} required value={mode === 'signup' || firebaseConfigured ? email : identifier} onChange={(event) => mode === 'signup' || firebaseConfigured ? setEmail(event.target.value) : setIdentifier(event.target.value)} placeholder={mode === 'signup' || firebaseConfigured ? 'you@example.com' : 'Your username or email'} />
                </>
              )}
              <label htmlFor="auth-password">Password</label>
              <input id="auth-password" type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} minLength={mode === 'signup' && !firebaseConfigured ? 8 : 6} required value={password} onChange={(event) => setPassword(event.target.value)} placeholder={mode === 'signup' && !firebaseConfigured ? 'At least 8 characters' : 'Your password'} />
              {mode === 'login' && firebaseConfigured && <button className="auth-forgot" type="button" onClick={handlePasswordReset} disabled={busy}>Forgot password?</button>}
              <button className="auth-primary" type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'signup' ? 'Create account' : 'Sign in'}</button>
            </form>
          )}

          {message && <p className={`auth-message ${message.startsWith('Verification code sent') || message.startsWith('Password reset email sent') ? 'success' : ''}`} role="status">{message}</p>}

          {!confirmation && method === 'email' && firebaseConfigured && (
            <>
              <div className="auth-divider"><span>OR CONTINUE WITH</span></div>
              <button className="auth-google" type="button" onClick={handleGoogleSignIn} disabled={busy || !firebaseConfigured}>
                <svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#4285F4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.5 9.5 0 0 1-4.1 6.2v5h6.7c3.9-3.6 6-8.8 6-14.9Z" /><path fill="#34A853" d="M24 44c5.5 0 10.1-1.8 13.5-4.8l-6.7-5c-1.9 1.3-4.1 2.1-6.8 2.1-5.2 0-9.6-3.5-11.2-8.3H5.9v5.2A20.4 20.4 0 0 0 24 44Z" /><path fill="#FBBC05" d="M12.8 28a12 12 0 0 1 0-7.9v-5.2H5.9a20 20 0 0 0 0 18.3l6.9-5.2Z" /><path fill="#EA4335" d="M24 11.8c3 0 5.7 1 7.8 3.1l5.9-5.9A19.6 19.6 0 0 0 24 4 20.4 20.4 0 0 0 5.9 14.9l6.9 5.2c1.6-4.8 6-8.3 11.2-8.3Z" /></svg>
                Continue with Google
              </button>
            </>
          )}

          {!firebaseConfigured && <p className="auth-setup-notice" role="note">Local account login is ready on this computer. Google and phone sign-in can be enabled with Firebase setup.</p>}

          {!confirmation && method === 'email' && <p className="auth-switch">{mode === 'signup' ? 'Already have an account?' : "Don't have an account?"}<button type="button" onClick={() => { setMode(mode === 'signup' ? 'login' : 'signup'); setMessage('') }}>{mode === 'signup' ? 'Sign in' : 'Create an account'}</button></p>}
          <p className="auth-legal">By continuing, you agree this is a simulated paper-trading account. No real orders or money are involved.</p>
        </div>
      </section>
    </main>
  )
}

function TradingSetup({ user, onStart, onSignOut }) {
  return (
    <main className="setup-page">
      <section className="setup-card">
        <a className="auth-brand setup-brand" href="#setup"><BrandMark /><span>Tech Nifty</span></a>
        <span className="auth-step">PAPER TRADING · ACCOUNT SETUP</span>
        <h1>Workspace ready, {user.displayName?.split(' ')[0] || 'Trader'}.</h1>
        <p className="auth-subtitle">Your practice account starts with ₹10,00,000 in virtual funds. Set up your workspace and learn at your own pace.</p>
        <div className="setup-checklist">
          <div><span>01</span><p><strong>Explore market prices</strong><small>Browse supported NSE shares and the NIFTY 50 index.</small></p></div>
          <div><span>02</span><p><strong>Practice with virtual money</strong><small>Orders update your simulation only—no broker or real money is involved.</small></p></div>
          <div><span>03</span><p><strong>Build your watchlist</strong><small>Add companies you want to follow and review their price charts.</small></p></div>
        </div>
        <p className="setup-disclaimer">Market prices come from Yahoo Finance and may be delayed or unavailable.</p>
        <button className="auth-primary" type="button" onClick={onStart}>Open my trading workspace</button>
        <button className="auth-text-button setup-signout" type="button" onClick={onSignOut}>Sign out</button>
      </section>
    </main>
  )
}

function EmailVerificationScreen({ user, onVerified, onSignOut }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')

  const handleResend = async () => {
    setBusy(true)
    setMessage('')
    try {
      await sendEmailVerification(user)
      setMessage(`A verification link was sent to ${user.email}. Check your inbox and spam folder.`)
    } catch (error) {
      setMessage(authErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  const handleCheckVerification = async () => {
    setBusy(true)
    setMessage('')
    try {
      await reload(user)
      if (user.emailVerified) {
        await user.getIdToken(true)
        onVerified()
      } else {
        setMessage('Your email is not verified yet. Open the link in your inbox, then try again.')
      }
    } catch (error) {
      setMessage(authErrorMessage(error))
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="setup-page">
      <section className="setup-card">
        <a className="auth-brand setup-brand" href="#verify-email"><BrandMark /><span>Tech Nifty</span></a>
        <span className="auth-step">ONE MORE STEP · VERIFY YOUR EMAIL</span>
        <h1>Check your inbox.</h1>
        <p className="auth-subtitle">Open the verification link sent to <strong>{user.email}</strong>. Check your spam folder too. You need to verify your email before opening your trading workspace.</p>
        <button className="auth-primary" type="button" onClick={handleCheckVerification} disabled={busy}>
          {busy ? 'Checking…' : "I've verified my email"}
        </button>
        <button className="auth-text-button verification-resend" type="button" onClick={handleResend} disabled={busy}>Resend verification email</button>
        {message && <p className={`auth-message ${message.startsWith('A verification link was sent') ? 'success' : ''}`} role="status">{message}</p>}
        <button className="auth-text-button setup-signout" type="button" onClick={onSignOut} disabled={busy}>Sign out</button>
      </section>
    </main>
  )
}

function PriceChart({ points, symbol }) {
  const [hoverIndex, setHoverIndex] = useState(null)
  const width = 760
  const height = 232
  const priceTop = 15
  const priceBottom = 157
  const volumeTop = 178
  const volumeBottom = 222
  const padding = { left: 4, right: 4 }
  const values = points.flatMap((point) => [point.high, point.low, point.value]).filter(Number.isFinite)
  const minimum = Math.min(...values)
  const maximum = Math.max(...values)
  const spread = maximum - minimum || Math.max(maximum * 0.005, 1)
  const xFor = (index) => padding.left + ((index + 0.5) / points.length) * (width - padding.left - padding.right)
  const yFor = (value) => priceTop + ((maximum - value) / spread) * (priceBottom - priceTop)
  const candleWidth = Math.max(2, Math.min(9, (width - padding.left - padding.right) / points.length * 0.58))
  const maxVolume = Math.max(...points.map((point) => point.volume || 0), 1)
  const averagePoints = points.map((_, index) => {
    if (index < 19) return null
    const average = points.slice(index - 19, index + 1).reduce((total, point) => total + point.value, 0) / 20
    return [xFor(index), yFor(average)]
  }).filter(Boolean)
  const averagePath = averagePoints.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(2)},${y.toFixed(2)}`).join(' ')
  const activePoint = hoverIndex === null ? null : points[hoverIndex]
  const activeX = hoverIndex === null ? null : xFor(hoverIndex)
  const activeY = activePoint ? yFor(activePoint.value) : null
  const onPointerMove = (event) => {
    const bounds = event.currentTarget.getBoundingClientRect()
    const position = Math.min(0.9999, Math.max(0, (event.clientX - bounds.left) / bounds.width))
    setHoverIndex(Math.floor(position * points.length))
  }

  const open = (point) => Number.isFinite(point.open) ? point.open : point.value
  const high = (point) => Number.isFinite(point.high) ? point.high : point.value
  const low = (point) => Number.isFinite(point.low) ? point.low : point.value
  const close = (point) => point.value

  return (
    <div className="chart-visual">
      <svg
        className="price-chart"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Interactive candlestick chart with 20-period simple moving average and trading volume"
        onPointerMove={onPointerMove}
        onPointerLeave={() => setHoverIndex(null)}
      >
        {[0, 0.5, 1].map((position) => {
          const y = priceTop + (priceBottom - priceTop) * position
          const value = maximum - spread * position
          return <g key={position}><line x1="0" x2={width} y1={y} y2={y} stroke="#e6ece7" strokeDasharray="3 6" /><text x="4" y={y - 4} fill="#87958b" fontSize="9">{formatMarketPrice(value, symbol)}</text></g>
        })}
        <line x1="0" x2={width} y1="168" y2="168" stroke="#e6ece7" />
        {points.map((point, index) => {
          const x = xFor(index)
          const rising = close(point) >= open(point)
          const color = rising ? '#07865f' : '#cf6658'
          const bodyTop = Math.min(yFor(open(point)), yFor(close(point)))
          const bodyHeight = Math.max(1.2, Math.abs(yFor(open(point)) - yFor(close(point))))
          const volumeHeight = ((point.volume || 0) / maxVolume) * (volumeBottom - volumeTop)
          return <g key={point.time}>
            <line x1={x} x2={x} y1={yFor(high(point))} y2={yFor(low(point))} stroke={color} strokeWidth="1.2" />
            <rect x={x - candleWidth / 2} y={bodyTop} width={candleWidth} height={bodyHeight} rx=".5" fill={color} />
            <rect x={x - candleWidth / 2} y={volumeBottom - volumeHeight} width={candleWidth} height={volumeHeight} fill={color} opacity=".48" />
          </g>
        })}
        {averagePoints.length > 0 && <path d={averagePath} fill="none" stroke="#d38a27" strokeWidth="1.7" vectorEffect="non-scaling-stroke" />}
        {activePoint && <g>
          <line x1={activeX} x2={activeX} y1={priceTop} y2={volumeBottom} stroke="#77847b" strokeDasharray="3 3" />
          <circle cx={activeX} cy={activeY} r="3" fill="#d38a27" stroke="#fff" strokeWidth="1.5" />
        </g>}
      </svg>
      {activePoint && <div className={`chart-tooltip ${hoverIndex > points.length * 0.68 ? 'align-right' : ''}`}>
        <strong>{new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(activePoint.time)}</strong>
        <span>O <b>{formatMarketPrice(open(activePoint), symbol)}</b></span><span>H <b>{formatMarketPrice(high(activePoint), symbol)}</b></span>
        <span>L <b>{formatMarketPrice(low(activePoint), symbol)}</b></span><span>C <b>{formatMarketPrice(close(activePoint), symbol)}</b></span>
      </div>}
    </div>
  )
}

function TradingDashboard({ user, onSignOut }) {
  const [quotes, setQuotes] = useState({})
  const [watchlist, setWatchlist] = useState(DEFAULT_WATCHLIST)
  const [watchlistBusy, setWatchlistBusy] = useState(false)
  const [watchlistError, setWatchlistError] = useState('')
  const [selectedSymbol, setSelectedSymbol] = useState(DEFAULT_WATCHLIST[0])
  const [timeframe, setTimeframe] = useState('1D')
  const [chartPoints, setChartPoints] = useState([])
  const [cash, setCash] = useState(STARTING_CASH)
  const [holdings, setHoldings] = useState({})
  const [trades, setTrades] = useState([])
  const [quantity, setQuantity] = useState('1')
  const [orderSide, setOrderSide] = useState('buy')
  const [search, setSearch] = useState('')
  const [searchOpen, setSearchOpen] = useState(false)
  const [quoteStatus, setQuoteStatus] = useState('loading')
  const [quoteError, setQuoteError] = useState('')
  const [chartError, setChartError] = useState('')
  const [lastUpdated, setLastUpdated] = useState(null)
  const [now, setNow] = useState(() => new Date())
  const dateLabel = new Intl.DateTimeFormat('en-IN', { weekday: 'long', month: 'long', day: '2-digit', year: 'numeric' }).format(now).toUpperCase()
  const greeting = now.getHours() < 12 ? 'Good morning' : now.getHours() < 17 ? 'Good afternoon' : 'Good evening'
  const [refreshing, setRefreshing] = useState(false)
  const [orderMessage, setOrderMessage] = useState('')
  const [backendStatus, setBackendStatus] = useState('loading')
  const [backendError, setBackendError] = useState('')
  const [orderSubmitting, setOrderSubmitting] = useState(false)
  const [activeSection, setActiveSection] = useState('overview')
  const [menuOpen, setMenuOpen] = useState(false)
  const [tradeNote, setTradeNote] = useState('')
  const [riskStopPercent, setRiskStopPercent] = useState('2')
  const [completedLessons, setCompletedLessons] = useState([])
  const [lessonError, setLessonError] = useState('')
  const [resetting, setResetting] = useState(false)

  const asset = getAsset(selectedSymbol)
  const isIndex = asset.type === 'Index'
  const selectedQuote = quotes[selectedSymbol]
  const chartAnalysis = analyzeChart(chartPoints)
  const matchingAssets = MARKET_ASSETS.filter((item) => `${item.ticker} ${item.name}`.toLowerCase().includes(search.trim().toLowerCase()))
  const currentHolding = holdings[selectedSymbol] || { shares: 0, averageCost: 0 }
  const maxBuyQuantity = selectedQuote ? Math.floor((cash / selectedQuote.price) * 100) / 100 : 0
  const maxSellQuantity = currentHolding.shares

  const loadAccount = useCallback(async () => {
    try {
      const token = await user.getIdToken()
      const [account, savedWatchlist] = await Promise.all([
        requestApi('/api/account', {}, token),
        requestApi('/api/watchlist', {}, token),
      ])
      setCash(account.cash)
      setHoldings(account.holdings)
      setTrades(account.trades)
      setCompletedLessons(account.lessonsCompleted || [])
      setWatchlist(savedWatchlist.symbols)
      setSelectedSymbol((current) => savedWatchlist.symbols.includes(current)
        ? current
        : savedWatchlist.symbols[0] || DEFAULT_WATCHLIST[0])
      setBackendStatus('connected')
      setBackendError('')
    } catch (error) {
      setBackendStatus('error')
      setBackendError(error.message)
    }
  }, [user])

  const loadQuotes = useCallback(async () => {
    const symbolsToRefresh = new Set([...watchlist, ...Object.keys(holdings), '^NSEI'])
    const results = await Promise.allSettled(
      MARKET_ASSETS
        .filter((marketAsset) => symbolsToRefresh.has(marketAsset.symbol))
        .map(async (marketAsset) => [marketAsset.symbol, await requestChart(marketAsset.symbol, '1d', '1m')]),
    )
    const nextQuotes = {}
    results.forEach((result) => {
      if (result.status === 'fulfilled') nextQuotes[result.value[0]] = result.value[1]
    })
    if (Object.keys(nextQuotes).length > 0) {
      setQuotes((current) => ({ ...current, ...nextQuotes }))
      setLastUpdated(Date.now())
      setQuoteStatus('connected')
      setQuoteError('')
    } else {
      setQuoteStatus('error')
      setQuoteError('Could not load market quotes. Check your connection and retry.')
    }
  }, [holdings, watchlist])

  const refreshQuotes = useCallback(() => {
    setRefreshing(true)
    return loadQuotes().finally(() => setRefreshing(false))
  }, [loadQuotes])

  useEffect(() => {
    const updateTime = () => setNow(new Date())
    const timer = window.setInterval(updateTime, 60000)
    return () => window.clearInterval(timer)
  }, [])

  useEffect(() => {
    let active = true
    const loadInitialAccount = async () => {
      try {
        const token = await user.getIdToken()
        const [account, savedWatchlist] = await Promise.all([
          requestApi('/api/account', {}, token),
          requestApi('/api/watchlist', {}, token),
        ])
        if (!active) return
        setCash(account.cash)
        setHoldings(account.holdings)
        setTrades(account.trades)
        setCompletedLessons(account.lessonsCompleted || [])
        setWatchlist(savedWatchlist.symbols)
        setSelectedSymbol((current) => savedWatchlist.symbols.includes(current)
          ? current
          : savedWatchlist.symbols[0] || DEFAULT_WATCHLIST[0])
        setBackendStatus('connected')
        setBackendError('')
      } catch (error) {
        if (!active) return
        setBackendStatus('error')
        setBackendError(error.message)
      }
    }
    loadInitialAccount()
    return () => { active = false }
  }, [user])

  useEffect(() => {
    const initialRefreshId = window.setTimeout(loadQuotes, 0)
    const intervalId = window.setInterval(loadQuotes, 60000)
    return () => {
      window.clearTimeout(initialRefreshId)
      window.clearInterval(intervalId)
    }
  }, [loadQuotes])

  useEffect(() => {
    if (!['overview', 'markets'].includes(activeSection)) return undefined
    let active = true
    const { range, interval } = RANGE_OPTIONS[timeframe]

    const refreshChart = () => {
      requestChart(selectedSymbol, range, interval)
        .then((data) => {
          if (!active) return
          setChartPoints(data.points)
          setChartError(data.points.length ? '' : 'No chart history is available for this range.')
        })
        .catch((error) => {
          if (!active) return
          setChartPoints([])
          setChartError(error.message)
        })
    }

    refreshChart()
    const refreshId = window.setInterval(refreshChart, 60000)
    return () => {
      active = false
      window.clearInterval(refreshId)
    }
  }, [activeSection, selectedSymbol, timeframe])

  const saveWatchlist = async (symbols) => {
    if (watchlistBusy) return false
    setWatchlistBusy(true)
    setWatchlistError('')
    try {
      const result = await requestApi('/api/watchlist', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ symbols }),
      }, await user.getIdToken())
      setWatchlist(result.symbols)
      return true
    } catch (error) {
      setWatchlistError(error.message)
      return false
    } finally {
      setWatchlistBusy(false)
    }
  }

  const addToWatchlist = async (symbol) => {
    if (watchlist.includes(symbol)) {
      setSelectedSymbol(symbol)
      setActiveSection('markets')
      setSearch('')
      setSearchOpen(false)
      return
    }
    if (!await saveWatchlist([...watchlist, symbol])) return
    setSelectedSymbol(symbol)
    setActiveSection('markets')
    setSearch('')
    setSearchOpen(false)
  }

  const removeFromWatchlist = async (symbol) => {
    const nextWatchlist = watchlist.filter((item) => item !== symbol)
    if (!await saveWatchlist(nextWatchlist)) return
    if (selectedSymbol === symbol) setSelectedSymbol(nextWatchlist[0] || DEFAULT_WATCHLIST[0])
  }

  const placeOrder = async (event) => {
    event.preventDefault()
    const amount = Number(quantity)
    if (isIndex) {
      setOrderMessage('Indices are view-only. Select a listed company to trade.')
      return
    }
    if (!selectedQuote || !Number.isFinite(amount) || amount <= 0) {
      setOrderMessage('Enter a valid quantity and wait for a market quote.')
      return
    }
    const value = amount * selectedQuote.price
    if (orderSide === 'buy' && value > cash) {
      setOrderMessage('Not enough paper cash for this order.')
      return
    }
    if (orderSide === 'sell' && amount > currentHolding.shares) {
      setOrderMessage(`You only hold ${currentHolding.shares} shares to sell.`)
      return
    }

    setOrderSubmitting(true)
    try {
      const idToken = await user.getIdToken()
      const result = await requestApi('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: selectedSymbol,
          side: orderSide,
          quantity: amount,
          price: selectedQuote.price,
          note: tradeNote,
        }),
      }, idToken)
      setCash(result.account.cash)
      setHoldings(result.account.holdings)
      setTrades(result.account.trades)
      setTradeNote('')
      setBackendError('')
      setOrderMessage(`${orderSide === 'buy' ? 'Bought' : 'Sold'} ${amount} ${asset.ticker} at ${formatPrice(result.trade.price)}.`)
    } catch (error) {
      setOrderMessage(error.message)
      if (error.message.includes('fetch') || error.name === 'TimeoutError' || error.message.includes('(401)')) {
        setBackendStatus('error')
        setBackendError(error.message)
      }
    } finally {
      setOrderSubmitting(false)
    }
  }

  const portfolioValue = Object.entries(holdings).reduce((total, [symbol, holding]) => (
    total + holding.shares * (quotes[symbol]?.price ?? holding.averageCost)
  ), 0)
  const totalAccountValue = cash + portfolioValue
  const riskBudget = totalAccountValue * 0.01
  const stopPercent = Number(riskStopPercent)
  const suggestedRiskQuantity = selectedQuote && stopPercent > 0
    ? Math.min(maxBuyQuantity, Math.floor((riskBudget / (selectedQuote.price * stopPercent / 100)) * 100) / 100)
    : 0
  const portfolioChange = totalAccountValue - STARTING_CASH
  const portfolioChangePercent = STARTING_CASH ? (portfolioChange / STARTING_CASH) * 100 : 0
  const selectedChange = selectedQuote ? selectedQuote.price - selectedQuote.previousClose : null
  const selectedChangePercent = selectedQuote && selectedQuote.previousClose
    ? (selectedChange / selectedQuote.previousClose) * 100
    : null

  const scrollTo = (sectionId) => {
    setActiveSection(sectionId)
    setMenuOpen(false)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const completeLesson = async (lessonId) => {
    setLessonError('')
    try {
      const result = await requestApi('/api/lessons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lessonId }),
      }, await user.getIdToken())
      setCompletedLessons(result.completed)
    } catch (error) {
      setLessonError(error.message)
    }
  }

  const resetPracticeAccount = async () => {
    if (!window.confirm('Reset your practice account to ₹10,00,000? This removes all paper trades and holdings.')) return
    setResetting(true)
    try {
      const account = await requestApi('/api/account/reset', { method: 'POST' }, await user.getIdToken())
      setCash(account.cash)
      setHoldings(account.holdings)
      setTrades(account.trades)
      setCompletedLessons([])
      setBackendError('')
      setOrderMessage('Practice account reset. Your ₹10,00,000 virtual balance is ready.')
    } catch (error) {
      setBackendError(error.message)
    } finally {
      setResetting(false)
    }
  }
  return (
    <main className="app-shell">
      <aside className={`sidebar ${menuOpen ? 'menu-open' : ''}`}>
        <a className="brand" href="#overview" onClick={(event) => { event.preventDefault(); scrollTo('overview') }}>
          <BrandMark />
          <span>Tech Nifty</span>
        </a>
        <p className="sidebar-label">WORKSPACE</p>
        <nav className="side-nav" aria-label="Main navigation">
          <button aria-current={activeSection === 'overview' ? 'page' : undefined} className={`nav-link ${activeSection === 'overview' ? 'active' : ''}`} type="button" onClick={() => scrollTo('overview')}><Icon name="grid" />Overview</button>
          <button aria-current={activeSection === 'markets' ? 'page' : undefined} className={`nav-link ${activeSection === 'markets' ? 'active' : ''}`} type="button" onClick={() => scrollTo('markets')}><Icon name="chart" />Markets</button>
          <button aria-current={activeSection === 'portfolio' ? 'page' : undefined} className={`nav-link ${activeSection === 'portfolio' ? 'active' : ''}`} type="button" onClick={() => scrollTo('portfolio')}><Icon name="wallet" />Portfolio</button>
          <button aria-current={activeSection === 'activity' ? 'page' : undefined} className={`nav-link ${activeSection === 'activity' ? 'active' : ''}`} type="button" onClick={() => scrollTo('activity')}><Icon name="activity" />Activity</button>
          <button aria-current={activeSection === 'learn' ? 'page' : undefined} className={`nav-link ${activeSection === 'learn' ? 'active' : ''}`} type="button" onClick={() => scrollTo('learn')}><Icon name="book" />Learn</button>
        </nav>

        <div className="sidebar-bottom">
          <div className="account-card">
            <span className="account-avatar">{(user.displayName || user.email || user.phoneNumber || 'P').slice(0, 1).toUpperCase()}</span>
            <span className="account-info"><strong>{user.displayName || user.email?.split('@')[0] || 'Paper trader'}</strong><span>{user.email || user.phoneNumber || 'Practice mode'}</span></span>
            <button className="account-menu sign-out-button" type="button" onClick={resetPracticeAccount} disabled={resetting}>{resetting ? 'Resetting…' : 'Reset account'}</button>
          </div>
          <p className="sidebar-footnote">Market data by Yahoo Finance.<br />Paper trading only — no real money.</p>
        </div>
      </aside>

      <section className="main-area">
        <header className="topbar">
          <button className="menu-toggle" type="button" aria-label={menuOpen ? 'Close navigation menu' : 'Open navigation menu'} aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}><Icon name={menuOpen ? 'close' : 'menu'} size={19} /></button>
          <div className="breadcrumb"><span>Workspace</span><Icon name="chevron" size={14} /><strong>{({ overview: 'Overview', markets: 'Markets', portfolio: 'Portfolio', activity: 'Activity', learn: 'Learn' })[activeSection]}</strong></div>
          <div className="topbar-actions">
            <div className="global-search">
              <Icon name="search" size={17} />
              <input
                aria-label="Search stocks"
                placeholder="Search stocks..."
                value={search}
                onChange={(event) => { setSearch(event.target.value); setSearchOpen(true) }}
                onFocus={() => setSearchOpen(true)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') setSearchOpen(false)
                  if (event.key === 'Enter' && matchingAssets[0]) addToWatchlist(matchingAssets[0].symbol)
                }}
              />
              {searchOpen && search.trim() && (
                <div className="search-results">
                  {matchingAssets.length ? matchingAssets.map((item) => (
                    <button key={item.symbol} type="button" onClick={() => addToWatchlist(item.symbol)}>
                      <span className="search-ticker">{item.ticker}</span><span>{item.name}</span>
                    </button>
                  )) : <p>No matching stocks in this market.</p>}
                </div>
              )}
            </div>
            <button className="icon-button notification-button" type="button" aria-label="Notifications"><Icon name="bell" size={18} /><span /></button>
            <span className="signed-in-email" title={user.email || user.phoneNumber || ''}>{user.email || user.phoneNumber || user.displayName}</span>
            <button className="user-avatar user-signout" type="button" onClick={onSignOut} aria-label="Sign out">{(user.displayName || user.email || user.phoneNumber || 'P').slice(0, 1).toUpperCase()}</button>
          </div>
        </header>
        {menuOpen && <button className="menu-backdrop" type="button" aria-label="Close navigation menu" onClick={() => setMenuOpen(false)} />}

        <div className="content">
          <div hidden={activeSection !== 'overview'}>
          <section className="welcome-row">
            <div>
              <p className="eyebrow">{dateLabel} <span className="eyebrow-separator">/</span> YOUR MARKET, AT A GLANCE</p>
              <h1>{greeting}{user.displayName ? `, ${user.displayName.split(' ')[0]}` : ''}<span className="heading-period">.</span></h1>
              <p className="welcome-copy">Practice with purpose. Every trade is a chance to learn.</p>
            </div>
            <button className="refresh-button" type="button" onClick={refreshQuotes} disabled={refreshing}>
              <Icon name="refresh" size={16} /><span>{refreshing ? 'Refreshing' : 'Refresh data'}</span>
            </button>
          </section>
          </div>

          <section hidden={activeSection !== 'overview'} className="stat-grid" aria-label="Portfolio summary">
            <article className="stat-card primary-stat">
              <div className="stat-top"><span>Total account value</span><span className="stat-icon"><Icon name="wallet" size={17} /></span></div>
              <strong className="stat-value">{formatPrice(totalAccountValue, 0)}</strong>
              <div className="stat-foot"><span className={portfolioChange >= 0 ? 'positive-text' : 'negative-text'}>{portfolioChange >= 0 ? '+' : ''}{formatPrice(portfolioChange, 2)} ({portfolioChangePercent.toFixed(2)}%)</span><span>all time</span></div>
            </article>
            <article className="stat-card">
              <div className="stat-top"><span>Available cash</span><span className="stat-icon"><Icon name="wallet" size={17} /></span></div>
              <strong className="stat-value">{formatPrice(cash, 0)}</strong>
              <div className="stat-foot"><span className="subtle-text">Ready to invest</span><span>INR</span></div>
            </article>
            <article className="stat-card">
              <div className="stat-top"><span>Invested</span><span className="stat-icon"><Icon name="chart" size={17} /></span></div>
              <strong className="stat-value">{formatPrice(portfolioValue, 0)}</strong>
              <div className="stat-foot"><span className="subtle-text">{Object.keys(holdings).length} open positions</span><span>market value</span></div>
            </article>
            <article className="stat-card market-stat">
              <div className="stat-top"><span>NIFTY 50</span><span className={`connection-dot ${quoteStatus}`} /></div>
              <strong className="stat-value">{formatMarketPrice(quotes['^NSEI']?.price, '^NSEI')}</strong>
              <div className="stat-foot">
                <span className={quotes['^NSEI'] && quotes['^NSEI'].price >= quotes['^NSEI'].previousClose ? 'positive-text' : 'negative-text'}>
                  {quotes['^NSEI'] ? `${quotes['^NSEI'].price >= quotes['^NSEI'].previousClose ? '+' : ''}${((quotes['^NSEI'].price - quotes['^NSEI'].previousClose) / quotes['^NSEI'].previousClose * 100).toFixed(2)}%` : quoteStatus === 'error' ? 'Unavailable' : 'Loading quote'}
                </span>
                <span>{quoteStatus === 'connected' ? `Updated ${formatTime(lastUpdated)}` : 'NSE index'}</span>
              </div>
            </article>
          </section>

          {quoteError && <div className="inline-alert" role="status">{quoteError} <button type="button" onClick={refreshQuotes}>Try again</button></div>}
          {backendError && <div className="inline-alert" role="alert">Trading backend unavailable: {backendError} <button type="button" onClick={() => { setBackendStatus('loading'); loadAccount() }}>Reconnect</button></div>}

          <div className="dashboard-grid" hidden={activeSection !== 'overview' && activeSection !== 'markets'}>
            <section className="panel chart-panel">
              <div className="panel-heading">
                <div><span className="panel-kicker">MARKET OVERVIEW</span><h2>Stock performance</h2></div>
                <span className={`market-status ${quoteStatus}`}><span className="status-dot" />{quoteStatus === 'connected' ? 'Connected' : quoteStatus === 'error' ? 'Offline' : 'Connecting'}</span>
              </div>
              <div className="asset-heading">
                <span className="asset-logo">{asset.ticker.slice(0, 1)}</span>
                <div className="asset-title"><strong>{asset.ticker}</strong><span>{asset.name} <i>·</i> {asset.exchange}</span></div>
                <div className="asset-price">
                  <strong>{formatMarketPrice(selectedQuote?.price, selectedSymbol)}</strong>
                  <span className={selectedChange !== null && selectedChange >= 0 ? 'positive-text' : 'negative-text'}>
                    {selectedChange !== null ? `${selectedChange >= 0 ? '+' : ''}${formatMarketPrice(selectedChange, selectedSymbol)} (${selectedChangePercent?.toFixed(2)}%)` : 'Waiting for quote'}
                  </span>
                </div>
              </div>
              <div className="market-metrics">
                <div><span>OPEN</span><strong>{formatMarketPrice(selectedQuote?.dayOpen, selectedSymbol)}</strong></div>
                <div><span>HIGH</span><strong className="positive-text">{formatMarketPrice(selectedQuote?.dayHigh, selectedSymbol)}</strong></div>
                <div><span>LOW</span><strong className="negative-text">{formatMarketPrice(selectedQuote?.dayLow, selectedSymbol)}</strong></div>
                <div><span>PREV. CLOSE</span><strong>{formatMarketPrice(selectedQuote?.previousClose, selectedSymbol)}</strong></div>
              </div>
              <div className="chart-wrap">
                {chartPoints.length > 1
                  ? <PriceChart points={chartPoints} symbol={selectedSymbol} />
                  : <div className="chart-empty">{chartError || 'Loading price history...'}</div>}
              </div>
              <div className="chart-footer">
                <div className="chart-legend">
                  <span className="legend-item"><span className="legend-dot bullish" />Bullish</span>
                  <span className="legend-item"><span className="legend-dot bearish" />Bearish</span>
                  <span className="legend-item"><span className="legend-line" />SMA 20</span>
                  <span className="legend-item"><span className="legend-volume" />Volume</span>
                </div>
                <div className="timeframe-picker" aria-label="Chart time range">
                  {Object.keys(RANGE_OPTIONS).map((range) => (
                    <button key={range} className={timeframe === range ? 'selected' : ''} type="button" onClick={() => setTimeframe(range)}>{range}</button>
                  ))}
                </div>
              </div>
              <section className="chart-analysis" hidden={activeSection !== 'markets'} aria-label="Educational chart analysis">
                <div className="chart-analysis-heading">
                  <div><span className="panel-kicker">LEARN FROM THE CHART</span><h3>Chart se kya samajh aa raha hai?</h3></div>
                  <span className="analysis-period">{timeframe} view</span>
                </div>
                {chartAnalysis ? (
                  <div className="chart-analysis-grid">
                    <article className="analysis-card">
                      <span>Trend · SMA 20</span>
                      <strong className={chartAnalysis.smaDistance === null ? '' : chartAnalysis.smaDistance >= 0 ? 'positive-text' : 'negative-text'}>
                        {chartAnalysis.smaDistance === null ? 'More data needed' : `${chartAnalysis.smaDistance >= 0 ? '+' : ''}${chartAnalysis.smaDistance.toFixed(2)}%`}
                      </strong>
                      <p>{chartAnalysis.smaDistance === null ? '20 candles ke baad average trend yahan dikhega.' : `Current price 20-candle average se ${chartAnalysis.smaDistance >= 0 ? 'upar' : 'neeche'} hai.`}</p>
                    </article>
                    <article className="analysis-card">
                      <span>Momentum · RSI 14</span>
                      <strong className={chartAnalysis.rsi === null ? '' : chartAnalysis.rsi >= 70 ? 'negative-text' : chartAnalysis.rsi <= 30 ? 'positive-text' : ''}>
                        {chartAnalysis.rsi === null ? 'More data needed' : `${chartAnalysis.rsi.toFixed(1)} · ${chartAnalysis.rsi >= 70 ? 'High' : chartAnalysis.rsi <= 30 ? 'Low' : 'Neutral'}`}
                      </strong>
                      <p>{chartAnalysis.rsi === null ? 'RSI calculate karne ke liye kam se kam 15 candles chahiye.' : 'RSI recent price momentum dikhata hai; 70+ high aur 30- low zone hai.'}</p>
                    </article>
                    <article className="analysis-card">
                      <span>Recent move · 5 candles</span>
                      <strong className={chartAnalysis.momentum === null ? '' : chartAnalysis.momentum >= 0 ? 'positive-text' : 'negative-text'}>
                        {chartAnalysis.momentum === null ? 'More data needed' : `${chartAnalysis.momentum >= 0 ? '+' : ''}${chartAnalysis.momentum.toFixed(2)}%`}
                      </strong>
                      <p>{chartAnalysis.momentum === null ? 'Recent move dikhane ke liye aur candles chahiye.' : 'Pichhle 5 candles ka price change; timeframe ke hisaab se duration badalta hai.'}</p>
                    </article>
                    <article className="analysis-card">
                      <span>Volume · recent vs previous</span>
                      <strong className={chartAnalysis.volumeChange === null ? '' : chartAnalysis.volumeChange >= 0 ? 'positive-text' : 'negative-text'}>
                        {chartAnalysis.volumeChange === null ? 'Not available' : `${chartAnalysis.volumeChange >= 0 ? '+' : ''}${chartAnalysis.volumeChange.toFixed(1)}%`}
                      </strong>
                      <p>{chartAnalysis.volumeChange === null ? 'Is range ke liye volume comparison available nahi hai.' : 'Recent 5 candles ka average volume, usse pehle ke 5 candles se compare kiya hai.'}</p>
                    </article>
                  </div>
                ) : <p className="analysis-empty">Chart history aate hi analysis yahan dikhega.</p>}
                <p className="analysis-disclaimer">Yeh historical chart ka educational summary hai, future prediction ya buy/sell recommendation nahi. Price kyun badla, yeh jaanne ke liye news aur company fundamentals bhi check karein.</p>
              </section>
            </section>

            <section className="panel order-panel">
              <div className="panel-heading order-heading">
                <div><span className="panel-kicker">PAPER TRADING</span><h2>Place an order</h2></div>
                <span className="paper-badge">DEMO</span>
              </div>
              <div className="order-asset">
                <span className="asset-logo small">{asset.ticker.slice(0, 1)}</span>
                <div><strong>{asset.ticker}</strong><span>{formatMarketPrice(selectedQuote?.price, selectedSymbol)}</span></div>
                <span className="exchange-tag">{asset.exchange}</span>
              </div>
              <div className="side-switch" role="group" aria-label="Order side">
                <button type="button" className={orderSide === 'buy' ? 'buy-selected' : ''} onClick={() => { setOrderSide('buy'); setOrderMessage('') }}>Buy</button>
                <button type="button" className={orderSide === 'sell' ? 'sell-selected' : ''} onClick={() => { setOrderSide('sell'); setOrderMessage('') }}>Sell</button>
              </div>
              <form className="order-form" onSubmit={placeOrder}>
                <label htmlFor="order-quantity">Quantity <span>Shares available: {orderSide === 'buy' ? formatCompact(maxBuyQuantity) : formatCompact(maxSellQuantity)}</span></label>
                <div className="quantity-field">
                  <input id="order-quantity" type="number" min="0.01" step="0.01" value={quantity} onChange={(event) => setQuantity(event.target.value)} />
                  <span>SHARES</span>
                </div>
                <div className="order-summary"><span>Market price</span><strong>{formatPrice(selectedQuote?.price)}</strong></div>
                <div className="order-summary"><span>Estimated total</span><strong>{selectedQuote && Number(quantity) > 0 ? formatPrice(selectedQuote.price * Number(quantity)) : '—'}</strong></div>
                <div className="risk-planner">
                  <label htmlFor="risk-distance">Practice risk planner</label>
                  <div className="risk-plan-row"><span>Exit distance</span><div className="risk-percent-field"><input id="risk-distance" type="number" min="0.1" max="20" step="0.1" value={riskStopPercent} onChange={(event) => setRiskStopPercent(event.target.value)} /><span>%</span></div></div>
                  <div className="risk-plan-row"><span>1% account risk budget</span><strong>{formatPrice(riskBudget, 0)}</strong></div>
                  <button className="risk-size-button" type="button" disabled={!selectedQuote || suggestedRiskQuantity <= 0} onClick={() => setQuantity(String(suggestedRiskQuantity))}>Use suggested size: {formatCompact(suggestedRiskQuantity)} shares</button>
                  <small>Learning estimate only—not an actual stop-loss order or financial advice.</small>
                </div>
                <label className="journal-label" htmlFor="trade-note">Trade journal <span>Optional · max 500 chars</span></label>
                <textarea id="trade-note" className="trade-note-input" maxLength={500} value={tradeNote} onChange={(event) => setTradeNote(event.target.value)} placeholder="Why are you taking this trade? Write your plan…" />
                <p className="risk-hint">Practice tip: one stock mein account balance ka chhota hissa hi lagayein.</p>
                <button className={`submit-order ${orderSide}`} type="submit" disabled={!selectedQuote || isIndex || backendStatus !== 'connected' || orderSubmitting}>
                  {backendStatus === 'loading' || orderSubmitting
                    ? 'Connecting…'
                    : isIndex ? 'Index not tradable' : `${orderSide === 'buy' ? 'Buy' : 'Sell'} ${asset.ticker}`}<Icon name="arrow" size={16} />
                </button>
                <p className="order-message" aria-live="polite">{orderMessage || (backendStatus === 'loading'
                  ? 'Connecting to your paper account…'
                  : isIndex ? 'Indices are for market reference only.' : 'Orders use live quotes. Paper trading only.')}</p>
              </form>
            </section>
          </div>

          <section hidden={activeSection !== 'portfolio'} className="panel table-panel portfolio-panel">
            <div className="panel-heading table-heading">
              <div><span className="panel-kicker">YOUR INVESTMENTS</span><h2>Portfolio holdings</h2></div>
              <span className="count-badge">{Object.keys(holdings).length} positions</span>
            </div>
            {Object.keys(holdings).length ? (
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Asset</th><th>Shares</th><th>Avg. cost</th><th>Market price</th><th>Market value</th><th>Profit / loss</th><th aria-label="Trade asset" /></tr></thead>
                  <tbody>
                    {Object.entries(holdings).map(([symbol, holding]) => {
                      const heldAsset = getAsset(symbol)
                      const marketPrice = quotes[symbol]?.price ?? holding.averageCost
                      const marketValue = holding.shares * marketPrice
                      const profitLoss = (marketPrice - holding.averageCost) * holding.shares
                      const profitLossPercent = holding.averageCost ? ((marketPrice - holding.averageCost) / holding.averageCost) * 100 : 0
                      return (
                        <tr key={symbol}>
                          <td><div className="table-asset"><span className="asset-logo tiny">{heldAsset.ticker.slice(0, 1)}</span><span><strong>{heldAsset.ticker}</strong><small>{heldAsset.name}</small></span></div></td>
                          <td>{formatCompact(holding.shares)}</td>
                          <td>{formatPrice(holding.averageCost)}</td>
                          <td className="price-cell">{formatMarketPrice(marketPrice, symbol)}</td>
                          <td className="price-cell">{formatPrice(marketValue, 0)}</td>
                          <td><span className={`change-pill ${profitLoss >= 0 ? 'up' : 'down'}`}>{profitLoss >= 0 ? '+' : ''}{formatPrice(profitLoss, 0)} ({profitLossPercent >= 0 ? '+' : ''}{profitLossPercent.toFixed(2)}%)</span></td>
                          <td><button type="button" className="trade-position" onClick={() => { setSelectedSymbol(symbol); setOrderSide('sell'); scrollTo('markets') }}>Trade</button></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="empty-portfolio">
                <strong>Your portfolio is empty</strong>
                <p>Buy a stock in paper mode and your shares, current value, and profit or loss will appear here.</p>
                <button type="button" onClick={() => scrollTo('markets')}>Explore markets</button>
              </div>
            )}
          </section>

          <div className={`lower-grid ${activeSection === 'activity' ? 'single-column' : ''}`} hidden={activeSection !== 'overview' && activeSection !== 'markets' && activeSection !== 'activity'}>
            <section hidden={activeSection === 'activity'} className="panel table-panel">
              <div className="panel-heading table-heading">
                <div><span className="panel-kicker">YOUR MARKETS</span><h2>Watchlist</h2></div>
                <span className="count-badge">{watchlist.length} assets</span>
              </div>
              <div className="table-scroll">
                <table>
                  <thead><tr><th>Asset</th><th>Price</th><th>24h change</th><th>Volume</th><th aria-label="Watchlist actions" /></tr></thead>
                  <tbody>
                    {watchlist.map((symbol) => {
                      const item = getAsset(symbol)
                      const quote = quotes[symbol]
                      const change = quote && quote.previousClose ? ((quote.price - quote.previousClose) / quote.previousClose) * 100 : null
                      return (
                        <tr key={symbol} className={symbol === selectedSymbol ? 'current-row' : ''} onClick={() => setSelectedSymbol(symbol)}>
                          <td><div className="table-asset"><span className="asset-logo tiny">{item.ticker.slice(0, 1)}</span><span><strong>{item.ticker}</strong><small>{item.name}</small></span></div></td>
                          <td className="price-cell">{formatMarketPrice(quote?.price, symbol)}</td>
                          <td><span className={`change-pill ${change === null ? 'neutral' : change >= 0 ? 'up' : 'down'}`}>{change === null ? '—' : `${change >= 0 ? '+' : ''}${change.toFixed(2)}%`}</span></td>
                          <td className="volume-cell">{quote ? formatCompact(quote.volume) : '—'}</td>
                          <td><button type="button" className="row-action row-remove" aria-label={`Remove ${item.ticker} from watchlist`} disabled={watchlistBusy} onClick={(event) => { event.stopPropagation(); removeFromWatchlist(symbol) }}><Icon name="close" size={14} /></button></td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
                {!watchlist.length && <div className="empty-watchlist">Your watchlist is empty. Search for an asset to add it.</div>}
              </div>
              <div className="watchlist-add">
                <Icon name="plus" size={16} />
                <input
                  aria-label="Add a stock to your watchlist"
                  placeholder="Add an asset by name or ticker..."
                  value={search}
                  onChange={(event) => { setSearch(event.target.value); setSearchOpen(true) }}
                  onFocus={() => setSearchOpen(true)}
                  onKeyDown={(event) => { if (event.key === 'Enter' && matchingAssets[0]) addToWatchlist(matchingAssets[0].symbol) }}
                />
                <span>{watchlistBusy ? 'Saving…' : `${watchlist.length} / ${MARKET_ASSETS.length}`}</span>
                {searchOpen && search.trim() && <div className="search-results watchlist-results">{matchingAssets.map((item) => <button key={item.symbol} type="button" disabled={watchlistBusy} onClick={() => addToWatchlist(item.symbol)}><span className="search-ticker">{item.ticker}</span><span>{item.name}</span></button>)}</div>}
              </div>
              {watchlistError && <p className="watchlist-error" role="alert">{watchlistError}</p>}
            </section>

            <section hidden={activeSection !== 'activity' && activeSection !== 'overview'} className="panel activity-panel">
              <div className="panel-heading table-heading">
                <div><span className="panel-kicker">RECENT ORDERS</span><h2>Activity</h2></div>
                <span className="count-badge">{trades.length} trades</span>
              </div>
              {trades.length ? (
                <div className="activity-list">
                  {trades.slice(0, 5).map((trade) => {
                    const tradedAsset = getAsset(trade.symbol)
                    return <div className="activity-row" key={trade.id}>
                      <span className={`activity-icon ${trade.side}`}><Icon name={trade.side === 'buy' ? 'arrow' : 'chevron'} size={15} /></span>
                      <span className="activity-info"><strong>{trade.side === 'buy' ? 'Bought' : 'Sold'} {tradedAsset.ticker}</strong><small>{trade.shares} shares · {formatTime(trade.time)}{trade.note ? ` · ${trade.note}` : ''}</small></span>
                      <strong className="activity-value">{formatPrice(trade.price * trade.shares, 0)}</strong>
                    </div>
                  })}
                </div>
              ) : (
                <div className="empty-activity"><span className="empty-icon"><Icon name="activity" size={19} /></span><strong>No trades yet</strong><p>Your paper trades will show up here.</p></div>
              )}
            </section>
          </div>

          <section hidden={activeSection !== 'learn'} className="learning-section">
            <div className="learning-heading">
              <div><span className="panel-kicker">TRADING SCHOOL</span><h2>Learn as you practice</h2><p>Short lessons to help you make thoughtful decisions—one trade at a time.</p></div>
              <span className="learning-progress">{completedLessons.length} / {LEARNING_LESSONS.length} complete</span>
            </div>
            <div className="learning-grid">
              {LEARNING_LESSONS.map((lesson) => {
                const isComplete = completedLessons.includes(lesson.id)
                return (
                  <article className={`lesson-card ${isComplete ? 'completed' : ''}`} key={lesson.id}>
                    <details>
                      <summary><span className="lesson-number">{isComplete ? '✓' : lesson.number}</span><span className="lesson-heading"><strong>{lesson.title}</strong><small>{lesson.summary}</small></span><span className="lesson-chevron"><Icon name="chevron" size={16} /></span></summary>
                      <div className="lesson-content"><p>{lesson.detail}</p><div className="lesson-takeaway"><strong>Yaad rakhein</strong><span>{lesson.takeaway}</span></div>
                        <button type="button" className="lesson-complete" disabled={isComplete} onClick={() => completeLesson(lesson.id)}>{isComplete ? 'Lesson completed' : 'Mark as learned'}</button>
                      </div>
                    </details>
                  </article>
                )
              })}
            </div>
            {lessonError && <p className="lesson-error" role="alert">{lessonError}</p>}
          </section>

          <footer className="page-footer">
            <span><span className="footer-dot" /> Paper trading environment</span>
            <span>Prices provided by Yahoo Finance · Refreshes every 60 seconds</span>
          </footer>
        </div>
      </section>
    </main>
  )
}

function App() {
  const [user, setUser] = useState(() => {
    if (firebaseConfigured) return null
    const savedSession = sessionStorage.getItem('tandem-local-session')
    if (!savedSession) return null
    try {
      const session = JSON.parse(savedSession)
      if (typeof session.token !== 'string' || typeof session.user?.uid !== 'string') {
        sessionStorage.removeItem('tandem-local-session')
        return null
      }
      return {
        ...session.user,
        getIdToken: async () => session.token,
        isLocal: true,
      }
    } catch (error) {
      console.error('Could not restore the saved trader session.', error)
      sessionStorage.removeItem('tandem-local-session')
      return null
    }
  })
  const [setupComplete, setSetupComplete] = useState(() => (
    user ? localStorage.getItem(`tech-nifty-setup:${user.uid}`) === 'complete' : false
  ))
  const [authLoading, setAuthLoading] = useState(firebaseConfigured)
  const [emailVerified, setEmailVerified] = useState(false)

  const handleLocalAuthentication = (session) => {
    sessionStorage.setItem('tandem-local-session', JSON.stringify(session))
    setSetupComplete(localStorage.getItem(`tech-nifty-setup:${session.user.uid}`) === 'complete')
    setUser({
      ...session.user,
      getIdToken: async () => session.token,
      isLocal: true,
    })
  }

  const signOutLocalUser = () => {
    sessionStorage.removeItem('tandem-local-session')
    setSetupComplete(false)
    setUser(null)
  }

  const completeTradingSetup = () => {
    localStorage.setItem(`tech-nifty-setup:${user.uid}`, 'complete')
    setSetupComplete(true)
  }

  useEffect(() => {
    if (!firebaseConfigured) return undefined
    return onAuthStateChanged(firebaseAuth, (signedInUser) => {
      setUser(signedInUser)
      setEmailVerified(!signedInUser?.email || signedInUser.emailVerified)
      setSetupComplete(signedInUser
        ? localStorage.getItem(`tech-nifty-setup:${signedInUser.uid}`) === 'complete'
        : false)
      setAuthLoading(false)
    }, () => {
      setUser(null)
      setEmailVerified(false)
      setSetupComplete(false)
      setAuthLoading(false)
    })
  }, [])

  if (!firebaseConfigured) return user
    ? setupComplete
      ? <TradingDashboard user={user} onSignOut={signOutLocalUser} />
      : <TradingSetup user={user} onStart={completeTradingSetup} onSignOut={signOutLocalUser} />
    : <AuthScreen onAuthenticated={handleLocalAuthentication} />
  if (authLoading) return <main className="auth-loading"><BrandMark /><span>Preparing your paper-trading workspace…</span></main>
  if (!user) return <AuthScreen onAuthenticated={() => {}} />
  if (!emailVerified) {
    return <EmailVerificationScreen
      user={user}
      onVerified={() => setEmailVerified(true)}
      onSignOut={() => signOut(firebaseAuth)}
    />
  }
  return setupComplete
    ? <TradingDashboard user={user} onSignOut={() => signOut(firebaseAuth)} />
    : <TradingSetup user={user} onStart={completeTradingSetup} onSignOut={() => signOut(firebaseAuth)} />
}

export default App
