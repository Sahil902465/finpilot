import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import './App.css'
import {
  deletePhoneTransaction,
  firebaseAuth,
  subscribeToPhoneTransactions,
  type AuthIdentity,
  type FirebaseAuthAdapter,
} from './firebase'

type TransactionType = 'Income' | 'Expense'
type Theme = 'light' | 'dark'
type Frequency = 'Weekly' | 'Monthly' | 'Yearly'
type Transaction = {
  id: string
  name: string
  category: string
  date: string
  amount: number
  type: TransactionType
  source?: 'android'
}
type Budget = { category: string; limit: number }
type Goal = { id: string; name: string; target: number; current: number; deadline: string }
type Recurring = {
  id: string
  name: string
  category: string
  amount: number
  type: TransactionType
  frequency: Frequency
  nextDate: string
  lastPaidDate?: string
}
type ImportRow = { transaction: Omit<Transaction, 'id'> | null; reason: string; duplicate: boolean }
type Notice = { id: string; title: string; message: string; kind: 'warning' | 'success' | 'info' }
type PhoneSyncData = {
  uid: string
  status: 'connected' | 'error'
  transactions: Transaction[]
  error?: string
}

const transactionKey = 'finpilot_transactions'
const budgetKey = 'finpilot_budgets'
const noPhoneTransactions: Transaction[] = []
const initialTransactions: Transaction[] = [
  { id: '1', name: 'Salary', category: 'Salary', date: '2026-12-01', amount: 25000, type: 'Income' },
  { id: '2', name: 'Freelance', category: 'Other Income', date: '2026-11-30', amount: 15000, type: 'Income' },
  { id: '3', name: 'Food & Dining', category: 'Food', date: '2026-12-01', amount: 1200, type: 'Expense' },
  { id: '4', name: 'Shopping', category: 'Shopping', date: '2026-11-30', amount: 4500, type: 'Expense' },
  { id: '5', name: 'Transport', category: 'Travel', date: '2026-11-28', amount: 800, type: 'Expense' },
  { id: '6', name: 'Other Expenses', category: 'Other', date: '2026-11-27', amount: 300, type: 'Expense' },
]
const initialBudgets: Budget[] = [
  { category: 'Food', limit: 5000 },
  { category: 'Shopping', limit: 3000 },
  { category: 'Travel', limit: 2000 },
]
const currencies = ['INR', 'USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD']
const expenseCategories = ['Food', 'Shopping', 'Travel', 'Bills', 'Education', 'Health', 'Entertainment', 'Home', 'Other']
const incomeCategories = ['Salary', 'Other Income', 'Freelance', 'Business', 'Investment', 'Other']
const menu = [
  { name: 'Dashboard', icon: '⌂' },
  { name: 'Transactions', icon: '⇄' },
  { name: 'Budgets', icon: '◉' },
  { name: 'Analytics', icon: '▥' },
  { name: 'AI Insights', icon: '✧' },
  { name: 'Savings Goals', icon: '◎' },
  { name: 'Recurring', icon: '↻' },
  { name: 'Notifications', icon: '♧' },
  { name: 'Settings', icon: '⚙' },
]

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

const normalizeTransactions = (value: unknown): Transaction[] | null => {
  if (!Array.isArray(value)) return null
  const result: Transaction[] = []
  for (const item of value) {
    if (!isRecord(item)) return null
    const { id, name, category, date, amount, type, source } = item
    if (
      (typeof id !== 'string' && typeof id !== 'number') ||
      typeof name !== 'string' ||
      typeof category !== 'string' ||
      typeof date !== 'string' ||
      typeof amount !== 'number' ||
      !Number.isFinite(amount) ||
      amount < 0 ||
      (type !== 'Income' && type !== 'Expense')
    ) return null
    result.push({
      id: String(id),
      name,
      category,
      date,
      amount,
      type,
      ...(source === 'android' ? { source: 'android' as const } : {}),
    })
  }
  return result
}

function isInitialSample(value: unknown): boolean {
  const parsed = normalizeTransactions(value)
  if (!parsed || parsed.length !== initialTransactions.length) return false
  const signature = (items: Transaction[]) => items
    .map(({ id, name, category, date, amount, type }) => [id, name, category, date, amount, type].join('|'))
    .sort()
    .join('\n')
  return signature(parsed) === signature(initialTransactions)
}

const isBudgets = (value: unknown): value is Budget[] =>
  Array.isArray(value) && value.every((item) =>
    isRecord(item) && typeof item.category === 'string' && typeof item.limit === 'number' &&
    Number.isFinite(item.limit) && item.limit >= 0)

const isGoals = (value: unknown): value is Goal[] =>
  Array.isArray(value) && value.every((item) =>
    isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string' &&
    typeof item.target === 'number' && Number.isFinite(item.target) && item.target > 0 &&
    typeof item.current === 'number' && Number.isFinite(item.current) && item.current >= 0 &&
    typeof item.deadline === 'string')

const isRecurringList = (value: unknown): value is Recurring[] =>
  Array.isArray(value) && value.every((item) =>
    isRecord(item) && typeof item.id === 'string' && typeof item.name === 'string' &&
    typeof item.category === 'string' && typeof item.amount === 'number' &&
    Number.isFinite(item.amount) && item.amount > 0 &&
    (item.type === 'Income' || item.type === 'Expense') &&
    (item.frequency === 'Weekly' || item.frequency === 'Monthly' || item.frequency === 'Yearly') &&
    typeof item.nextDate === 'string')

function readStored<T>(key: string, fallback: T, validate: (value: unknown) => value is T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    const parsed: unknown = JSON.parse(raw)
    return validate(parsed) ? parsed : fallback
  } catch {
    return fallback
  }
}

function localDate(date = new Date()): string {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function monthStart(date: Date): string {
  return localDate(new Date(date.getFullYear(), date.getMonth(), 1))
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        cell += '"'
        index += 1
      } else {
        quoted = !quoted
      }
    } else if (char === ',' && !quoted) {
      row.push(cell.trim())
      cell = ''
    } else if ((char === '\n' || char === '\r') && !quoted) {
      if (char === '\r' && text[index + 1] === '\n') index += 1
      row.push(cell.trim())
      if (row.some((value) => value.length > 0)) rows.push(row)
      row = []
      cell = ''
    } else {
      cell += char
    }
  }
  if (quoted) throw new Error('The CSV has an unclosed quoted field.')
  row.push(cell.trim())
  if (row.some((value) => value.length > 0)) rows.push(row)
  return rows
}

function parseDate(value: string): string | null {
  const input = value.trim()
  const iso = input.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (iso) {
    const [, year, month, day] = iso
    const date = new Date(Number(year), Number(month) - 1, Number(day))
    return date.getFullYear() === Number(year) && date.getMonth() === Number(month) - 1 &&
      date.getDate() === Number(day) ? localDate(date) : null
  }
  const dayFirst = input.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/)
  if (dayFirst) {
    const [, day, month, year] = dayFirst
    const date = new Date(Number(year), Number(month) - 1, Number(day))
    return date.getFullYear() === Number(year) && date.getMonth() === Number(month) - 1 &&
      date.getDate() === Number(day) ? localDate(date) : null
  }
  const parsed = new Date(input)
  return Number.isNaN(parsed.getTime()) ? null : localDate(parsed)
}

function inferCategory(name: string, type: TransactionType): string {
  const text = name.toLowerCase()
  if (type === 'Income') {
    if (/salary|payroll/.test(text)) return 'Salary'
    if (/freelance|consult/.test(text)) return 'Freelance'
    if (/interest|dividend|invest/.test(text)) return 'Investment'
    return 'Other Income'
  }
  if (/food|grocery|restaurant|cafe|swiggy|zomato|dining/.test(text)) return 'Food'
  if (/uber|ola|fuel|petrol|bus|metro|train|flight|travel|taxi/.test(text)) return 'Travel'
  if (/rent|electric|water|internet|bill|utility/.test(text)) return 'Bills'
  if (/doctor|medical|pharmacy|health|hospital/.test(text)) return 'Health'
  if (/movie|netflix|spotify|game|entertain/.test(text)) return 'Entertainment'
  if (/amazon|shop|clothes|store|mall/.test(text)) return 'Shopping'
  return 'Other'
}

function parsePaymentText(text: string): ImportRow[] {
  const normalized = text.replace(/\r/g, '')
  const blocks = normalized
    .split(/\n{2,}|\n(?=(?:[A-Z][A-Za-z]{2,}|Today|Yesterday)\b)/)
    .map((block) => block.replace(/\n+/g, ' ').trim())
    .filter(Boolean)

  return blocks.map((block) => {
    const amountMatch = block.match(/(?:₹|rs\.?|inr|amount(?: of)?)[\s:]*(?:₹|rs\.?|inr)?[\s]*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i)
    const amount = amountMatch ? Math.abs(Number(amountMatch[1].replace(/,/g, ''))) : NaN

    const lower = block.toLowerCase()
    const todayMatch = lower.match(/\btoday\b/)
    const yesterdayMatch = lower.match(/\byesterday\b/)
    const dateMatch = block.match(/\b(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})\b/)
    const monthDateMatch = block.match(/\b(\d{1,2}\s+(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)[A-Za-z]*\s*,?\s*\d{2,4})\b/i)
    let date: string | null = null
    if (todayMatch) date = localDate()
    else if (yesterdayMatch) date = localDate(new Date(Date.now() - 86400000))
    else if (dateMatch) date = parseDate(dateMatch[1])
    else if (monthDateMatch) date = parseDate(monthDateMatch[1])

    const income = /\b(received|credited|cashback|refund|deposited|added to)\b/i.test(block)
    const expense = /\b(paid|debited|spent|sent|purchased|payment|purchase|charged|used)\b/i.test(block)
    const type: TransactionType = income && !expense ? 'Income' : 'Expense'

    const payeeMatch = block.match(/(?:paid\s+(?:to|at)|sent\s+to|transferred\s+to|purchase(?:d)?\s+(?:at|from)|debited\s+(?:to|for)|received\s+from|credited\s+(?:by|from)|refund\s+from)[\s:]*([^.\n]+?)(?:\s+(?:for|via|using|on|at|from|with|ref|txn|upi)\b|[.!]|$)/i)
      ?? block.match(/\b(?:merchant|payee|beneficiary)\s*(?:name)?\s*[:-]\s*([^.\n]+?)(?:[.!]|$)/i)
    let name = payeeMatch?.[1]?.replace(/^(?:to|at|from)\s+/i, '').trim() ?? ''
    if (!name) {
      if (/phonepe/i.test(block)) name = 'PhonePe transaction'
      else if (/google pay|\bgpay\b/i.test(block)) name = 'Google Pay transaction'
      else if (/\bupi\b/i.test(block)) name = 'UPI transaction'
      else name = type === 'Income' ? 'Received payment' : 'Phone/GPay payment'
    }
    name = name.replace(/\s+(?:via|using)\s+.*/i, '').trim().slice(0, 100)

    const reason = !date
      ? 'Date not found. Copy includes a date.'
      : !Number.isFinite(amount) || amount <= 0
        ? 'Amount not found.'
        : ''
    const transaction = date && Number.isFinite(amount) && amount > 0
      ? { name, category: inferCategory(name, type), date, amount, type }
      : null

    return {
      transaction,
      reason,
      duplicate: false,
    }
  })
}

const csvCell = (value: string | number) => {
  let text = String(value)
  if (/^[=+\-@]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

type AuthView = 'login' | 'signup' | 'forgot'

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

function AuthScreen({
  provider,
  onAuthenticated,
}: {
  provider: FirebaseAuthAdapter
  onAuthenticated: (user: AuthIdentity) => void
}) {
  const [view, setView] = useState<AuthView>('login')
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  const changeView = (nextView: AuthView) => {
    setView(nextView)
    setError('')
    setSuccess('')
    setPassword('')
    setConfirmPassword('')
  }

  const submitLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    if (!email.trim()) {
      setError('Enter your email address.')
      return
    }
    if (!isValidEmail(email.trim())) {
      setError('Enter a valid email address.')
      return
    }
    if (!password) {
      setError('Enter your password.')
      return
    }
    if (password.length < 8) {
      setError('Your password must be at least 8 characters.')
      return
    }
    setLoading(true)
    try {
      const user = await provider.signInWithEmailAndPassword(email.trim().toLowerCase(), password)
      onAuthenticated(user)
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Unable to sign in. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const submitSignup = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    if (fullName.trim().length < 2) {
      setError('Enter your full name.')
      return
    }
    if (!isValidEmail(email.trim())) {
      setError('Enter a valid email address.')
      return
    }
    if (!password) {
      setError('Enter a password.')
      return
    }
    if (password.length < 8) {
      setError('Your password must be at least 8 characters.')
      return
    }
    if (!confirmPassword) {
      setError('Confirm your password.')
      return
    }
    if (password !== confirmPassword) {
      setError('Your passwords do not match.')
      return
    }
    setLoading(true)
    try {
      const user = await provider.createUserWithEmailAndPassword(
        fullName.trim(),
        email.trim().toLowerCase(),
        password
      )
      onAuthenticated(user)
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Unable to create your account. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  const submitForgot = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    setError('')
    setSuccess('')
    if (!email.trim()) {
      setError('Enter your email address.')
      return
    }
    if (!isValidEmail(email.trim())) {
      setError('Enter a valid email address.')
      return
    }
    setLoading(true)
    try {
      await provider.sendPasswordResetEmail(email.trim().toLowerCase())
      setSuccess('If an account exists for this address, password reset instructions have been sent.')
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'Unable to request a password reset. Please try again.')
    } finally {
      setLoading(false)
    }
  }

  return (
    <main className="auth-page">
      <div className="auth-shell">
        <section className="auth-story">
          <div className="auth-brand"><span className="auth-brand-mark">F</span><span>finpilot</span></div>
          <div className="auth-story-content">
            <div className="auth-eyebrow"><span /> YOUR FINANCIAL CLARITY, AWAITS</div>
            <h1>A calmer way to stay on top of your money.</h1>
            <p>Bring your everyday finances into focus with thoughtful tools for spending, saving, and planning.</p>
            <div className="auth-benefits">
              <div><span>↗</span><div><strong>See the whole picture</strong><small>One clear view of income and spending</small></div></div>
              <div><span>◎</span><div><strong>Build toward your goals</strong><small>Make steady progress feel tangible</small></div></div>
              <div><span>⌑</span><div><strong>Private by design</strong><small>Only your Android-imported transactions sync to Firebase</small></div></div>
            </div>
          </div>
          <div className="auth-story-footer">PERSONAL FINANCE, THOUGHTFULLY MANAGED</div>
          <div className="auth-decoration auth-decoration-one" />
          <div className="auth-decoration auth-decoration-two" />
        </section>

        <section className="auth-form-side">
          <div className="auth-card">
            <div className="auth-card-heading">
              <span className="auth-card-icon">{view === 'forgot' ? '⌑' : view === 'signup' ? '✦' : '↗'}</span>
              <div className="auth-eyebrow">{view === 'forgot' ? 'ACCOUNT RECOVERY' : 'WELCOME TO FINPILOT'}</div>
              <h2>{view === 'login' ? 'Welcome back' : view === 'signup' ? 'Create your account' : 'Reset your password'}</h2>
              <p>{view === 'login'
                ? 'Sign in to pick up where you left off.'
                : view === 'signup'
                  ? 'Start building a clearer picture of your finances.'
                  : 'Enter your email and we’ll show you the next steps.'}</p>
            </div>

            {view === 'login' && <form className="auth-form" onSubmit={submitLogin} noValidate>
              <label>Email address<input type="email" autoComplete="username" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /></label>
              <label>Password<div className="auth-password-field"><input type={showPassword ? 'text' : 'password'} autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" /><button type="button" className="password-toggle" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? 'Hide' : 'Show'}</button></div></label>
              <div className="auth-form-options auth-forgot-link"><button className="auth-link" type="button" onClick={() => changeView('forgot')}>Forgot password?</button></div>
              {error && <p className="auth-error" role="alert">{error}</p>}
              <button className="auth-submit" type="submit" disabled={loading}>{loading ? <><span className="auth-spinner" /> Signing in…</> : <>Sign in <span>→</span></>}</button>
              <p className="auth-switch">Don’t have an account? <button className="auth-link" type="button" onClick={() => changeView('signup')}>Sign up</button></p>
            </form>}

            {view === 'signup' && <form className="auth-form" onSubmit={submitSignup} noValidate>
              <label>Full name<input type="text" autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} placeholder="Your name" maxLength={80} /></label>
              <label>Email address<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /></label>
              <label>Password<div className="auth-password-field"><input type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="At least 8 characters" /><button type="button" className="password-toggle" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? 'Hide password' : 'Show password'}>{showPassword ? 'Hide' : 'Show'}</button></div></label>
              <label>Confirm password<div className="auth-password-field"><input type={showConfirmPassword ? 'text' : 'password'} autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Enter your password again" /><button type="button" className="password-toggle" onClick={() => setShowConfirmPassword((value) => !value)} aria-label={showConfirmPassword ? 'Hide confirmation password' : 'Show confirmation password'}>{showConfirmPassword ? 'Hide' : 'Show'}</button></div></label>
              {error && <p className="auth-error" role="alert">{error}</p>}
              <button className="auth-submit" type="submit" disabled={loading}>{loading ? <><span className="auth-spinner" /> Creating account…</> : <>Create account <span>→</span></>}</button>
              <p className="auth-switch">Already have an account? <button className="auth-link" type="button" onClick={() => changeView('login')}>Sign in</button></p>
            </form>}

            {view === 'forgot' && <form className="auth-form" onSubmit={submitForgot} noValidate>
              <label>Email address<input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" /></label>
              {error && <p className="auth-error" role="alert">{error}</p>}
              {success && <p className="auth-success" role="status">{success}</p>}
              <button className="auth-submit" type="submit" disabled={loading}>{loading ? <><span className="auth-spinner" /> Sending…</> : <>Send reset instructions <span>→</span></>}</button>
              <p className="auth-switch"><button className="auth-link" type="button" onClick={() => changeView('login')}>← Back to sign in</button></p>
            </form>}

            <div className="auth-card-footer"><span>⌑</span> Android-imported transactions sync securely to your account</div>
          </div>
        </section>
      </div>
    </main>
  )
}

function App() {
  const [activePage, setActivePage] = useState('Dashboard')
  const [authUser, setAuthUser] = useState<AuthIdentity | null>(null)
  const [authReady, setAuthReady] = useState(false)
  const [phoneSyncData, setPhoneSyncData] = useState<PhoneSyncData | null>(null)
  const [transactions, setTransactions] = useState<Transaction[]>(() =>
    readStored(transactionKey, initialTransactions, (value): value is Transaction[] => normalizeTransactions(value) !== null)
      .filter((item) => item.source !== 'android')
      .map((item) => ({ ...item, id: String(item.id) }))
  )
  const [isDemoData, setIsDemoData] = useState(() => {
    try {
      const savedMarker = localStorage.getItem('finpilot_is_demo')
      if (savedMarker !== null) return savedMarker === 'true'
      const savedTransactions = localStorage.getItem(transactionKey)
      return savedTransactions === null ? true : isInitialSample(JSON.parse(savedTransactions))
    } catch { return true }
  })
  const [budgets, setBudgets] = useState<Budget[]>(() => readStored(budgetKey, initialBudgets, isBudgets))
  const [goals, setGoals] = useState<Goal[]>(() => readStored('finpilot_goals', [], isGoals))
  const [recurring, setRecurring] = useState<Recurring[]>(() => readStored('finpilot_recurring', [], isRecurringList))
  const [profile, setProfile] = useState(() => {
    try {
      const saved = localStorage.getItem('finpilot_profile')
      if (!saved) return { displayName: 'Sahil', currency: 'INR' }
      const parsed: unknown = JSON.parse(saved)
      if (isRecord(parsed) && typeof parsed.displayName === 'string' &&
        typeof parsed.currency === 'string' && currencies.includes(parsed.currency)) {
        return { displayName: parsed.displayName, currency: parsed.currency }
      }
    } catch { /* malformed saved preferences fall back to defaults */ }
    return { displayName: 'Sahil', currency: 'INR' }
  })
  const [theme, setTheme] = useState<Theme>(() => {
    try {
      return localStorage.getItem('finpilot_theme') === 'dark' ? 'dark' : 'light'
    } catch {
      return 'light'
    }
  })
  const [readNotices, setReadNotices] = useState<string[]>(() => readStored(
    'finpilot_read_notifications',
    [],
    (value): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string')
  ))
  const [dismissedNotices, setDismissedNotices] = useState<string[]>(() => readStored(
    'finpilot_dismissed_notifications',
    [],
    (value): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string')
  ))
  const [notice, setNotice] = useState('')
  const [modal, setModal] = useState<'transaction' | 'budget' | 'goal' | 'contribution' | 'recurring' | 'paste' | 'phone-connect' | null>(null)
  const [pastedTransactions, setPastedTransactions] = useState('')
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null)
  const [editingGoal, setEditingGoal] = useState<Goal | null>(null)
  const [editingBudgetCategory, setEditingBudgetCategory] = useState<string | null>(null)
  const [editingRecurring, setEditingRecurring] = useState<Recurring | null>(null)
  const [contributionGoal, setContributionGoal] = useState<Goal | null>(null)
  const [transactionForm, setTransactionForm] = useState({ name: '', category: 'Food', date: localDate(), amount: '', type: 'Expense' as TransactionType })
  const [budgetForm, setBudgetForm] = useState({ category: '', limit: '' })
  const [goalForm, setGoalForm] = useState({ name: '', target: '', current: '0', deadline: '' })
  const [contributionAmount, setContributionAmount] = useState('')
  const [recurringForm, setRecurringForm] = useState({
    name: '', category: 'Bills', amount: '', type: 'Expense' as TransactionType,
    frequency: 'Monthly' as Frequency, nextDate: localDate(),
  })
  const [searchText, setSearchText] = useState('')
  const [filterType, setFilterType] = useState('All')
  const [filterCategory, setFilterCategory] = useState('All')
  const [filterStart, setFilterStart] = useState('')
  const [filterEnd, setFilterEnd] = useState('')
  const [minAmount, setMinAmount] = useState('')
  const [maxAmount, setMaxAmount] = useState('')
  const [sortBy, setSortBy] = useState('date-newest')
  const [page, setPage] = useState(1)
  const [dashboardRange, setDashboardRange] = useState('month')
  const [dashboardStart, setDashboardStart] = useState(monthStart(new Date()))
  const [dashboardEnd, setDashboardEnd] = useState(localDate())
  const [reportRange, setReportRange] = useState('month')
  const [reportStart, setReportStart] = useState(monthStart(new Date()))
  const [reportEnd, setReportEnd] = useState(localDate())
  const [importRows, setImportRows] = useState<ImportRow[] | null>(null)
  const [chatInput, setChatInput] = useState('')
  const [chatMessages, setChatMessages] = useState<{ role: 'user' | 'assistant'; text: string }[]>([])
  const [chatLoading, setChatLoading] = useState(false)
  const restoreInput = useRef<HTMLInputElement>(null)
  const csvInput = useRef<HTMLInputElement>(null)

  const showNotice = (message: string) => {
    setNotice(message)
  }

  const handleAuthenticated = (user: AuthIdentity) => {
    setAuthUser(user)
    setActivePage('Dashboard')
    if (user.displayName) setProfile((previous) => ({ ...previous, displayName: user.displayName ?? previous.displayName }))
  }

  const signOut = async () => {
    try {
      await firebaseAuth.signOut()
      setAuthUser(null)
    } catch (authError) {
      showNotice(authError instanceof Error ? authError.message : 'Unable to sign out. Please try again.')
    }
  }

  useEffect(() => {
    return firebaseAuth.onAuthStateChanged((user) => {
      setAuthUser(user)
      setAuthReady(true)
      if (user?.displayName) setProfile((previous) => ({ ...previous, displayName: user.displayName ?? previous.displayName }))
    })
  }, [])

  const phoneTransactions = authUser && phoneSyncData && phoneSyncData.uid === authUser.uid
    ? phoneSyncData.transactions
    : noPhoneTransactions
  const phoneSyncStatus = !authUser
    ? 'disconnected'
    : phoneSyncData && phoneSyncData.uid === authUser.uid
      ? phoneSyncData.status
      : 'connecting'
  const phoneSyncError = phoneSyncData && authUser && phoneSyncData.uid === authUser.uid
    ? phoneSyncData.error
    : undefined
  const allTransactions = useMemo(() => {
    const phoneIds = new Set(phoneTransactions.map((transaction) => transaction.id))
    return [
      ...phoneTransactions,
      ...transactions.filter((transaction) =>
        transaction.source !== 'android' && !phoneIds.has(transaction.id)),
    ]
  }, [phoneTransactions, transactions])

  useEffect(() => {
    if (!authUser?.uid) return
    const uid = authUser.uid
    return subscribeToPhoneTransactions(
      uid,
      (syncedTransactions) => {
        const transactionsFromPhone = syncedTransactions.map((transaction) => ({
          ...transaction,
          source: 'android' as const,
        }))
        setPhoneSyncData({ uid, status: 'connected', transactions: transactionsFromPhone })
        if (transactionsFromPhone.length > 0) {
          setTransactions((previous) => isInitialSample(previous) ? [] : previous)
          setIsDemoData(false)
        }
      },
      (error) => {
        setPhoneSyncData((previous) => ({
          uid,
          status: 'error',
          transactions: previous?.uid === uid ? previous.transactions : [],
          error: error.message,
        }))
        setNotice(`Phone transaction sync failed: ${error.message}`)
      },
    )
  }, [authUser?.uid])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 3500)
    return () => window.clearTimeout(timer)
  }, [notice])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try { localStorage.setItem('finpilot_theme', theme) } catch { showNotice('Theme could not be saved in this browser.') }
  }, [theme])

  useEffect(() => {
    const entries: [string, unknown][] = [
      [transactionKey, transactions],
      [budgetKey, budgets],
      ['finpilot_goals', goals],
      ['finpilot_recurring', recurring],
      ['finpilot_profile', profile],
      ['finpilot_read_notifications', readNotices],
      ['finpilot_dismissed_notifications', dismissedNotices],
      ['finpilot_is_demo', isDemoData],
    ]
    try {
      entries.forEach(([key, value]) => localStorage.setItem(key, JSON.stringify(value)))
    } catch {
      showNotice('Could not save your changes to local storage. Export a backup before leaving.')
    }
  }, [transactions, budgets, goals, recurring, profile, readNotices, dismissedNotices, isDemoData])

  const money = (amount: number) => {
    try {
      return new Intl.NumberFormat(undefined, {
        style: 'currency',
        currency: profile.currency,
        maximumFractionDigits: profile.currency === 'JPY' ? 0 : 2,
      }).format(amount)
    } catch {
      return `${profile.currency} ${amount.toLocaleString()}`
    }
  }

  const income = allTransactions.filter((item) => item.type === 'Income').reduce((sum, item) => sum + item.amount, 0)
  const expenses = allTransactions.filter((item) => item.type === 'Expense').reduce((sum, item) => sum + item.amount, 0)
  const balance = income - expenses
  const currentMonthTransactions = allTransactions.filter((item) => item.date.slice(0, 7) === localDate().slice(0, 7))
  const monthIncome = currentMonthTransactions.filter((item) => item.type === 'Income').reduce((sum, item) => sum + item.amount, 0)
  const monthExpenses = currentMonthTransactions.filter((item) => item.type === 'Expense').reduce((sum, item) => sum + item.amount, 0)

  const getDashboardTransactions = () => {
    const now = new Date()
    let start = ''
    let end = localDate()
    if (dashboardRange === 'month') start = monthStart(now)
    if (dashboardRange === 'lastMonth') {
      start = monthStart(new Date(now.getFullYear(), now.getMonth() - 1, 1))
      end = localDate(new Date(now.getFullYear(), now.getMonth(), 0))
    }
    if (dashboardRange === 'year') start = `${now.getFullYear()}-01-01`
    if (dashboardRange === 'custom') {
      start = dashboardStart
      end = dashboardEnd
    }
    return allTransactions.filter((item) => (!start || item.date >= start) && (!end || item.date <= end))
  }
  const dashboardTransactions = getDashboardTransactions()
  const dashboardIncome = dashboardTransactions.filter((item) => item.type === 'Income').reduce((sum, item) => sum + item.amount, 0)
  const dashboardExpenses = dashboardTransactions.filter((item) => item.type === 'Expense').reduce((sum, item) => sum + item.amount, 0)

  const aggregateCategories = (items: Transaction[]) => {
    const totals = new Map<string, number>()
    items.filter((item) => item.type === 'Expense').forEach((item) => {
      totals.set(item.category, (totals.get(item.category) ?? 0) + item.amount)
    })
    return [...totals.entries()].map(([category, total]) => ({ category, total })).sort((a, b) => b.total - a.total)
  }
  const allCategoryTotals = aggregateCategories(allTransactions)
  const dashboardCategories = aggregateCategories(dashboardTransactions)

  const getPeriodBounds = () => {
    const now = new Date()
    if (reportRange === 'week') {
      const mondayOffset = (now.getDay() + 6) % 7
      return { start: localDate(new Date(now.getFullYear(), now.getMonth(), now.getDate() - mondayOffset)), end: localDate() }
    }
    if (reportRange === 'year') return { start: `${now.getFullYear()}-01-01`, end: localDate() }
    if (reportRange === 'custom') return { start: reportStart, end: reportEnd }
    if (reportRange === 'lastMonth') {
      return {
        start: monthStart(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
        end: localDate(new Date(now.getFullYear(), now.getMonth(), 0)),
      }
    }
    return { start: monthStart(now), end: localDate() }
  }
  const reportBounds = getPeriodBounds()
  const reportTransactions = allTransactions.filter((item) =>
    (!reportBounds.start || item.date >= reportBounds.start) && (!reportBounds.end || item.date <= reportBounds.end))
  const reportIncome = reportTransactions.filter((item) => item.type === 'Income').reduce((sum, item) => sum + item.amount, 0)
  const reportExpenses = reportTransactions.filter((item) => item.type === 'Expense').reduce((sum, item) => sum + item.amount, 0)
  const reportCategories = aggregateCategories(reportTransactions)

  const monthlySeries = useMemo(() => {
    const today = new Date()
    return Array.from({ length: 6 }, (_, index) => {
      const date = new Date(today.getFullYear(), today.getMonth() - 5 + index, 1)
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`
      const monthTransactions = allTransactions.filter((item) => item.date.slice(0, 7) === key)
      return {
        label: date.toLocaleDateString(undefined, { month: 'short' }),
        income: monthTransactions.filter((item) => item.type === 'Income').reduce((sum, item) => sum + item.amount, 0),
        expenses: monthTransactions.filter((item) => item.type === 'Expense').reduce((sum, item) => sum + item.amount, 0),
      }
    })
  }, [allTransactions])

  const budgetStats = (categoryName: string) => {
    const spent = currentMonthTransactions
      .filter((item) => item.type === 'Expense' && item.category.toLowerCase() === categoryName.toLowerCase())
      .reduce((sum, item) => sum + item.amount, 0)
    const budget = budgets.find((item) => item.category.toLowerCase() === categoryName.toLowerCase())
    return { spent, limit: budget?.limit ?? 0, percent: budget?.limit ? (spent / budget.limit) * 100 : 0 }
  }

  const notifications = useMemo<Notice[]>(() => {
    const generated: Notice[] = []
    budgets.forEach((item) => {
      const spent = currentMonthTransactions.filter((transaction) =>
        transaction.type === 'Expense' && transaction.category.toLowerCase() === item.category.toLowerCase()
      ).reduce((sum, transaction) => sum + transaction.amount, 0)
      const percent = item.limit > 0 ? spent / item.limit : 0
      if (percent >= 100) generated.push({
        id: `budget-${item.category}`,
        title: `Budget exceeded: ${item.category}`,
        message: `You have spent ${money(spent)} of your ${money(item.limit)} monthly limit.`,
        kind: 'warning',
      })
      else if (percent >= 80) generated.push({
        id: `budget-${item.category}`,
        title: `Budget nearly reached: ${item.category}`,
        message: `${Math.round(percent * 100)}% of this month's ${item.category} budget has been used.`,
        kind: 'warning',
      })
    })
    const today = localDate()
    const weekAhead = localDate(new Date(new Date(`${today}T00:00:00`).getTime() + 7 * 86400000))
    recurring.filter((item) => item.type === 'Expense' && item.nextDate >= today && item.nextDate <= weekAhead)
      .forEach((item) => generated.push({
        id: `recurring-${item.id}-${item.nextDate}`,
        title: `Upcoming ${item.name}`,
        message: `${money(item.amount)} due ${item.nextDate}.`,
        kind: 'info',
      }))
    goals.filter((item) => item.current >= item.target * 0.75).forEach((item) => generated.push({
      id: `goal-${item.id}`,
      title: item.current >= item.target ? `Goal reached: ${item.name}` : `Great progress: ${item.name}`,
      message: item.current >= item.target
        ? 'You have reached your savings target.'
        : `${Math.round((item.current / item.target) * 100)}% of your savings target is complete.`,
      kind: 'success',
    }))
    return generated.filter((item) => !dismissedNotices.includes(item.id))
  }, [budgets, currentMonthTransactions, recurring, goals, profile.currency, dismissedNotices])
  const unreadCount = notifications.filter((item) => !readNotices.includes(item.id)).length

  const filteredTransactions = allTransactions.filter((item) => {
    const text = `${item.name} ${item.category}`.toLowerCase()
    return text.includes(searchText.toLowerCase()) &&
      (filterType === 'All' || item.type === filterType) &&
      (filterCategory === 'All' || item.category === filterCategory) &&
      (!filterStart || item.date >= filterStart) && (!filterEnd || item.date <= filterEnd) &&
      (minAmount === '' || item.amount >= Number(minAmount)) &&
      (maxAmount === '' || item.amount <= Number(maxAmount))
  }).sort((a, b) => {
    if (sortBy === 'date-oldest') return a.date.localeCompare(b.date)
    if (sortBy === 'amount-high') return b.amount - a.amount
    if (sortBy === 'amount-low') return a.amount - b.amount
    if (sortBy === 'name') return a.name.localeCompare(b.name)
    return b.date.localeCompare(a.date)
  })
  const pageSize = 10
  const pageCount = Math.max(1, Math.ceil(filteredTransactions.length / pageSize))
  const pagedTransactions = filteredTransactions.slice((page - 1) * pageSize, page * pageSize)

  useEffect(() => {
    if (page > pageCount) setPage(pageCount)
  }, [page, pageCount])

  const closeModal = () => {
    setModal(null)
    setPastedTransactions('')
    setEditingTransaction(null)
    setEditingBudgetCategory(null)
    setEditingGoal(null)
    setEditingRecurring(null)
    setContributionGoal(null)
  }

  const openPhoneCompanion = () => {
    if (!/Android/i.test(navigator.userAgent)) {
      showNotice('Open FinPilot on your Android phone to launch the phone companion.')
      return
    }
    window.location.href = 'finpilot://connect'
  }

  const openTransaction = (transaction?: Transaction) => {
    setEditingTransaction(transaction ?? null)
    setTransactionForm(transaction
      ? { name: transaction.name, category: transaction.category, date: transaction.date, amount: String(transaction.amount), type: transaction.type }
      : { name: '', category: 'Food', date: localDate(), amount: '', type: 'Expense' })
    setModal('transaction')
  }

  const saveTransaction = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const amountValue = Number(transactionForm.amount)
    if (!transactionForm.name.trim() || !Number.isFinite(amountValue) || amountValue <= 0 || !transactionForm.date) {
      showNotice('Enter a description, valid positive amount, and date.')
      return
    }
    const item: Transaction = {
      id: editingTransaction?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: transactionForm.name.trim(),
      category: transactionForm.category,
      date: transactionForm.date,
      amount: amountValue,
      type: transactionForm.type,
    }
    setTransactions((previous) => editingTransaction
      ? previous.map((transaction) => transaction.id === editingTransaction.id ? item : transaction)
      : [item, ...previous])
    setIsDemoData(false)
    closeModal()
    showNotice(editingTransaction ? 'Transaction updated.' : 'Transaction added.')
  }

  const deleteTransaction = async (id: string) => {
    if (!window.confirm('Delete this transaction? This cannot be undone.')) return
    const transaction = allTransactions.find((item) => item.id === id)
    if (transaction?.source === 'android') {
      if (!authUser) {
        showNotice('Sign in again before deleting a synced phone transaction.')
        return
      }
      try {
        await deletePhoneTransaction(authUser.uid, id)
      } catch (error) {
        showNotice(error instanceof Error ? error.message : 'Could not delete the synced phone transaction.')
        return
      }
      return
    }
    setTransactions((previous) => previous.filter((item) => item.id !== id))
    setIsDemoData(false)
    showNotice('Transaction deleted.')
  }

  const openBudget = (budget?: Budget) => {
    setEditingBudgetCategory(budget?.category ?? null)
    setBudgetForm({ category: budget?.category ?? '', limit: budget ? String(budget.limit) : '' })
    setModal('budget')
  }

  const saveBudget = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const categoryName = budgetForm.category.trim()
    const limit = Number(budgetForm.limit)
    if (!categoryName || !Number.isFinite(limit) || limit <= 0) {
      showNotice('Enter a category and a valid monthly limit.')
      return
    }
    setBudgets((previous) => {
      const existingCategory = editingBudgetCategory
      const targetExists = previous.some((item) =>
        item.category.toLowerCase() === categoryName.toLowerCase() &&
        item.category.toLowerCase() !== (existingCategory ?? '').toLowerCase())
      if (existingCategory) {
        const remaining = previous.filter((item) => item.category.toLowerCase() !== existingCategory.toLowerCase())
        if (targetExists) {
          return remaining.map((item) => item.category.toLowerCase() === categoryName.toLowerCase()
            ? { ...item, limit }
            : item)
        }
        return [...remaining, { category: categoryName, limit }]
      }
      const existing = previous.find((item) => item.category.toLowerCase() === categoryName.toLowerCase())
      return existing
        ? previous.map((item) => item.category.toLowerCase() === categoryName.toLowerCase() ? { ...item, category: categoryName, limit } : item)
        : [...previous, { category: categoryName, limit }]
    })
    closeModal()
    showNotice('Monthly budget saved.')
  }

  const deleteBudget = (categoryName: string) => {
    if (!window.confirm(`Delete the ${categoryName} budget?`)) return
    setBudgets((previous) => previous.filter((item) => item.category !== categoryName))
    showNotice('Budget deleted.')
  }

  const openGoal = (goal?: Goal) => {
    setEditingGoal(goal ?? null)
    setGoalForm(goal
      ? { name: goal.name, target: String(goal.target), current: String(goal.current), deadline: goal.deadline }
      : { name: '', target: '', current: '0', deadline: '' })
    setModal('goal')
  }

  const saveGoal = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const target = Number(goalForm.target)
    const current = Number(goalForm.current)
    if (!goalForm.name.trim() || !Number.isFinite(target) || target <= 0 ||
      !Number.isFinite(current) || current < 0 || !goalForm.deadline) {
      showNotice('Enter a goal name, positive target, valid current amount, and deadline.')
      return
    }
    const goal: Goal = {
      id: editingGoal?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: goalForm.name.trim(), target, current, deadline: goalForm.deadline,
    }
    setGoals((previous) => editingGoal
      ? previous.map((item) => item.id === goal.id ? goal : item)
      : [...previous, goal])
    closeModal()
    showNotice('Savings goal saved.')
  }

  const openContribution = (goal: Goal) => {
    setContributionGoal(goal)
    setContributionAmount('')
    setModal('contribution')
  }

  const saveContribution = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const amount = Number(contributionAmount)
    if (!contributionGoal || !Number.isFinite(amount) || amount <= 0) {
      showNotice('Enter a valid contribution amount.')
      return
    }
    setGoals((previous) => previous.map((item) => item.id === contributionGoal.id
      ? { ...item, current: item.current + amount }
      : item))
    closeModal()
    showNotice('Savings contribution added.')
  }

  const deleteGoal = (goal: Goal) => {
    if (!window.confirm(`Delete the "${goal.name}" savings goal?`)) return
    setGoals((previous) => previous.filter((item) => item.id !== goal.id))
    showNotice('Savings goal deleted.')
  }

  const openRecurring = (item?: Recurring) => {
    setEditingRecurring(item ?? null)
    setRecurringForm(item
      ? { name: item.name, category: item.category, amount: String(item.amount), type: item.type, frequency: item.frequency, nextDate: item.nextDate }
      : { name: '', category: 'Bills', amount: '', type: 'Expense', frequency: 'Monthly', nextDate: localDate() })
    setModal('recurring')
  }

  const saveRecurring = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const amount = Number(recurringForm.amount)
    if (!recurringForm.name.trim() || !Number.isFinite(amount) || amount <= 0 || !recurringForm.nextDate) {
      showNotice('Enter a description, positive amount, and next due date.')
      return
    }
    const item: Recurring = {
      id: editingRecurring?.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: recurringForm.name.trim(), category: recurringForm.category, amount,
      type: recurringForm.type, frequency: recurringForm.frequency, nextDate: recurringForm.nextDate,
    }
    setRecurring((previous) => editingRecurring
      ? previous.map((entry) => entry.id === item.id ? item : entry)
      : [...previous, item])
    closeModal()
    showNotice('Recurring item saved. FinPilot will not create transactions automatically.')
  }

  const deleteRecurring = (item: Recurring) => {
    if (!window.confirm(`Delete recurring item "${item.name}"?`)) return
    setRecurring((previous) => previous.filter((entry) => entry.id !== item.id))
    showNotice('Recurring item deleted.')
  }

  const advanceDate = (date: string, frequency: Frequency) => {
    const next = new Date(`${date}T00:00:00`)
    if (frequency === 'Weekly') next.setDate(next.getDate() + 7)
    else if (frequency === 'Monthly') next.setMonth(next.getMonth() + 1)
    else next.setFullYear(next.getFullYear() + 1)
    return localDate(next)
  }

  const markRecurringPaid = (item: Recurring) => {
    if (!window.confirm(`Record ${money(item.amount)} for "${item.name}" as paid on ${item.nextDate}?`)) return
    setTransactions((previous) => [{
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: item.name, category: item.category, date: item.nextDate, amount: item.amount, type: item.type,
    }, ...previous])
    setRecurring((previous) => previous.map((entry) => entry.id === item.id
      ? { ...entry, lastPaidDate: entry.nextDate, nextDate: advanceDate(entry.nextDate, entry.frequency) }
      : entry))
    showNotice('Payment recorded and next due date advanced.')
  }

  const handleCsvFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('Choose a CSV smaller than 5 MB.')
      const rows = parseCsv(await file.text())
      if (rows.length < 2) throw new Error('The CSV needs a header row and at least one transaction.')
      const headers = rows[0].map((header) => header.toLowerCase().replace(/[^a-z0-9]/g, ''))
      const findColumn = (aliases: string[]) => headers.findIndex((header) => aliases.some((alias) => header.includes(alias)))
      const dateColumn = findColumn(['date', 'transactiondate', 'datetime', 'timestamp'])
      const descriptionColumn = findColumn(['description', 'merchant', 'name', 'narration', 'details', 'remark', 'payee'])
      const amountColumn = findColumn(['amount', 'total', 'value'])
      const typeColumn = findColumn(['type', 'transactiontype', 'debitcredit', 'crdr'])
      const categoryColumn = findColumn(['category'])
      if (dateColumn < 0 || descriptionColumn < 0 || amountColumn < 0) {
        throw new Error('Could not find date, description, and amount columns. Check the CSV header row.')
      }
      if (rows.length > 1001) throw new Error('Import up to 1,000 transactions at a time.')
      const parsed: ImportRow[] = rows.slice(1).map((cells) => {
        const date = parseDate(cells[dateColumn] ?? '')
        const name = (cells[descriptionColumn] ?? '').trim()
        const rawAmount = (cells[amountColumn] ?? '').replace(/[₹$€£,\s]/g, '')
        const numericAmount = Number(rawAmount)
        const rawType = typeColumn >= 0 ? (cells[typeColumn] ?? '').toLowerCase() : ''
        const type: TransactionType = /income|credit|received|cr/.test(rawType) ||
          /received|refund|cashback|salary|credited|deposit/i.test(name)
          ? 'Income'
          : /expense|debit|sent|dr/.test(rawType)
            ? 'Expense'
            : 'Expense'
        const amount = Math.abs(numericAmount)
        const category = categoryColumn >= 0 && cells[categoryColumn]?.trim()
          ? cells[categoryColumn].trim()
          : inferCategory(name, type)
        const reason = !date ? 'Invalid or missing date.'
          : !name ? 'Missing description.'
            : !Number.isFinite(amount) || amount <= 0 ? 'Invalid or zero amount.'
              : ''
        const duplicate = Boolean(date && name && Number.isFinite(amount) && allTransactions.some((item) =>
          item.date === date && item.name.toLowerCase() === name.toLowerCase() &&
          item.amount === amount && item.type === type))
        return {
          transaction: date && name && Number.isFinite(amount) && amount > 0
            ? { name, category, date, amount, type }
            : null,
          reason: duplicate ? 'Already in your transactions.' : reason,
          duplicate,
        }
      })
      const seen = new Set<string>()
      parsed.forEach((row) => {
        if (!row.transaction || row.duplicate) return
        const item = row.transaction
        const key = `${item.date}|${item.name.toLowerCase()}|${item.amount}|${item.type}`
        if (seen.has(key)) {
          row.reason = 'Duplicate in this CSV file.'
          row.duplicate = true
        } else {
          seen.add(key)
        }
      })
      setImportRows(parsed)
      showNotice('CSV preview ready. Review rows before importing.')
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not read this CSV file.')
    } finally {
      event.target.value = ''
    }
  }

  const previewPastedTransactions = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const source = pastedTransactions.trim()
    if (!source) {
      showNotice('Paste at least one PhonePe or GPay message.')
      return
    }

    const parsed = parsePaymentText(source).map((row) => {
      if (!row.transaction) return row
      const item = row.transaction
      const duplicate = allTransactions.some((existing) =>
        existing.date === item.date &&
        existing.name.toLowerCase() === item.name.toLowerCase() &&
        existing.amount === item.amount &&
        existing.type === item.type)
      return duplicate
        ? { ...row, reason: 'Already in your transactions.', duplicate: true }
        : row
    })

    const seen = new Set<string>()
    parsed.forEach((row) => {
      if (!row.transaction || row.duplicate) return
      const item = row.transaction
      const key = `${item.date}|${item.name.toLowerCase()}|${item.amount}|${item.type}`
      if (seen.has(key)) {
        row.reason = 'Duplicate in this pasted text.'
        row.duplicate = true
      } else {
        seen.add(key)
      }
    })

    setImportRows(parsed)
    closeModal()
    showNotice('Phone/GPay preview ready. Review rows before importing.')
  }

  const confirmImport = () => {
    if (!importRows) return
    const importable = importRows.filter((row) => row.transaction && !row.duplicate)
    setTransactions((previous) => [
      ...importable.map((row) => ({
        ...row.transaction!,
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`,
      })),
      ...previous,
    ])
    setIsDemoData(false)
    setImportRows(null)
    showNotice(`Imported ${importable.length} transaction${importable.length === 1 ? '' : 's'}.`)
  }

  const exportTransactions = (items = allTransactions, fileName = 'FinPilot_Transactions.csv') => {
    if (items.length === 0) {
      showNotice('There are no transactions to export.')
      return
    }
    const lines = [
      ['Description', 'Category', 'Date', 'Amount', 'Type'],
      ...items.map((item) => [item.name, item.category, item.date, item.amount, item.type]),
    ].map((row) => row.map(csvCell).join(',')).join('\r\n')
    const blob = new Blob([lines], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = fileName
    link.click()
    URL.revokeObjectURL(url)
    showNotice('CSV export downloaded.')
  }

  const exportReport = () => exportTransactions(reportTransactions, 'FinPilot_Report.csv')

  const downloadBackup = () => {
    const backup = {
      application: 'FinPilot',
      version: 1,
      exportedAt: new Date().toISOString(),
      transactions: allTransactions, budgets, goals, recurring, profile, theme, readNotices, dismissedNotices,
    }
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `FinPilot_Backup_${localDate()}.json`
    link.click()
    URL.revokeObjectURL(url)
    showNotice('Private data backup downloaded to this device.')
  }

  const restoreBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      if (file.size > 10 * 1024 * 1024) throw new Error('Choose a backup smaller than 10 MB.')
      const parsed: unknown = JSON.parse(await file.text())
      if (!isRecord(parsed)) throw new Error('This file is not a valid FinPilot backup.')
      const restoredTransactions = normalizeTransactions(parsed.transactions)
      if (!restoredTransactions || !isBudgets(parsed.budgets) ||
        !isGoals(parsed.goals) || !isRecurringList(parsed.recurring)) {
        throw new Error('The backup is missing valid transactions, budgets, goals, or recurring data.')
      }
      const nextProfile = isRecord(parsed.profile) &&
        typeof parsed.profile.displayName === 'string' &&
        typeof parsed.profile.currency === 'string' &&
        currencies.includes(parsed.profile.currency)
        ? { displayName: parsed.profile.displayName, currency: parsed.profile.currency }
        : profile
      if (!window.confirm('Restore this backup and replace the data currently stored in this browser?')) return
      setTransactions(restoredTransactions.filter((item) => item.source !== 'android'))
      setBudgets(parsed.budgets)
      setGoals(parsed.goals)
      setRecurring(parsed.recurring)
      setProfile(nextProfile)
      if (parsed.theme === 'dark' || parsed.theme === 'light') setTheme(parsed.theme)
      if (Array.isArray(parsed.readNotices) && parsed.readNotices.every((item) => typeof item === 'string')) setReadNotices(parsed.readNotices)
      if (Array.isArray(parsed.dismissedNotices) && parsed.dismissedNotices.every((item) => typeof item === 'string')) setDismissedNotices(parsed.dismissedNotices)
      setIsDemoData(false)
      showNotice('Backup restored.')
    } catch (error) {
      showNotice(error instanceof Error ? error.message : 'Could not restore this backup.')
    } finally {
      event.target.value = ''
    }
  }

  const exportAllCsv = () => {
    const lines = [
      ['Record Type', 'Name / Category', 'Date', 'Amount / Limit', 'Details'],
      ...allTransactions.map((item) => ['Transaction', item.name, item.date, item.amount, `${item.category} · ${item.type}`]),
      ...budgets.map((item) => ['Budget', item.category, 'Monthly', item.limit, 'Category limit']),
      ...goals.map((item) => ['Savings goal', item.name, item.deadline, item.target, `Saved ${item.current}`]),
    ].map((row) => row.map(csvCell).join(',')).join('\r\n')
    const blob = new Blob([lines], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = 'FinPilot_Data_Export.csv'
    link.click()
    URL.revokeObjectURL(url)
    showNotice('Data export downloaded.')
  }

  const resetData = () => {
    if (!window.confirm('Permanently remove all FinPilot data from this browser? Download a backup first if you may need it.')) return
    setTransactions([])
    setIsDemoData(false)
    setBudgets([])
    setGoals([])
    setRecurring([])
    setReadNotices([])
    setDismissedNotices([])
    setProfile({ displayName: '', currency: 'INR' })
    setTheme('light')
    try {
      ;['finpilot_transactions', 'finpilot_budgets', 'finpilot_goals', 'finpilot_recurring',
        'finpilot_profile', 'finpilot_read_notifications', 'finpilot_dismissed_notifications',
        'finpilot_is_demo'].forEach((key) => localStorage.removeItem(key))
      showNotice('All FinPilot data has been removed from this browser.')
    } catch {
      showNotice('Some stored data could not be removed. Check this browser’s storage settings.')
    }
  }

  const markRead = (id: string) => setReadNotices((previous) => previous.includes(id) ? previous : [...previous, id])
  const markAllRead = () => setReadNotices((previous) => [...new Set([...previous, ...notifications.map((item) => item.id)])])
  const clearNotifications = () => {
    setDismissedNotices((previous) => [...new Set([...previous, ...notifications.map((item) => item.id)])])
    showNotice('Current notifications cleared.')
  }

  const assistantAnswer = (question: string) => {
    const topCategory = allCategoryTotals[0]
    const average = currentMonthTransactions.filter((item) => item.type === 'Expense').length
      ? monthExpenses / currentMonthTransactions.filter((item) => item.type === 'Expense').length
      : 0
    if (/budget|limit/i.test(question)) {
      const exceeded = budgets.map((item) => ({ ...item, ...budgetStats(item.category) }))
        .filter((item) => item.percent >= 100)
      return exceeded.length
        ? `Your ${exceeded.map((item) => item.category).join(', ')} ${exceeded.length === 1 ? 'budget is' : 'budgets are'} over the monthly limit. Review those categories and adjust upcoming spending if you can.`
        : `You have ${budgets.length} category budget${budgets.length === 1 ? '' : 's'} set. This month's recorded expenses are ${money(monthExpenses)} against ${money(budgets.reduce((sum, item) => sum + item.limit, 0))} in budget limits.`
    }
    if (/save|saving|goal/i.test(question)) {
      const savingsRate = monthIncome > 0 ? Math.max(0, ((monthIncome - monthExpenses) / monthIncome) * 100) : 0
      return `Recorded income this month is ${money(monthIncome)} and expenses are ${money(monthExpenses)}. Your current recorded savings rate is ${Math.round(savingsRate)}%. You can track a specific target in Savings Goals.`
    }
    if (/category|spend|expense/i.test(question)) {
      return topCategory
        ? `${topCategory.category} is your highest recorded spending category so far, at ${money(topCategory.total)}. This month's average expense transaction is ${money(average)}. These figures reflect only transactions you have recorded.`
        : 'There are no recorded expenses yet. Add or import transactions to see category patterns.'
    }
    return `Your recorded balance is ${money(balance)} across ${allTransactions.length} transactions. This month you recorded ${money(monthIncome)} income and ${money(monthExpenses)} expenses. I can help review spending, budgets, or savings based on your recorded data.`
  }

  const askAssistant = (question = chatInput) => {
    const prompt = question.trim()
    if (!prompt || chatLoading) return
    setChatMessages((previous) => [...previous, { role: 'user', text: prompt }])
    setChatInput('')
    setChatLoading(true)
    window.setTimeout(() => {
      setChatMessages((previous) => [...previous, { role: 'assistant', text: assistantAnswer(prompt) }])
      setChatLoading(false)
    }, 550)
  }

  const renderTransactionRows = (items: Transaction[], showActions = true) => items.map((item) => (
    <div className="transaction-row" key={item.id}>
      <div className={`transaction-icon ${item.type === 'Income' ? 'icon-income' : 'icon-expense'}`}>
        {item.type === 'Income' ? '↗' : '↘'}
      </div>
      <div className="transaction-details">
        <strong>{item.name}</strong>
        <small>{item.category} <span>·</span> {item.date}</small>
      </div>
      <strong className={item.type === 'Income' ? 'income-text' : 'expense-text'}>
        {item.type === 'Income' ? '+' : '−'}{money(item.amount)}
      </strong>
      {showActions && <div className="row-actions">
        {item.source !== 'android' && <button className="icon-btn" onClick={() => openTransaction(item)} aria-label={`Edit ${item.name}`} title="Edit">✎</button>}
        <button className="icon-btn danger" onClick={() => void deleteTransaction(item.id)} aria-label={`Delete ${item.name}`} title="Delete">×</button>
      </div>}
    </div>
  ))

  const renderDashboard = () => (
    <>
      <section className="welcome-strip">
        <div>
          <div className="eyebrow">PERSONAL FINANCE OVERVIEW</div>
          <h2>Your money, in focus.</h2>
          <p>Here’s how your finances are looking.</p>
        </div>
        <div className="range-control">
          <label htmlFor="dashboard-range">Period</label>
          <select id="dashboard-range" value={dashboardRange} onChange={(event) => setDashboardRange(event.target.value)}>
            <option value="month">This month</option>
            <option value="lastMonth">Last month</option>
            <option value="year">This year</option>
            <option value="all">All time</option>
            <option value="custom">Custom range</option>
          </select>
        </div>
      </section>
      {dashboardRange === 'custom' && <div className="inline-range">
        <label>From <input type="date" value={dashboardStart} onChange={(event) => setDashboardStart(event.target.value)} /></label>
        <label>To <input type="date" value={dashboardEnd} onChange={(event) => setDashboardEnd(event.target.value)} /></label>
      </div>}
      <section className="hero-grid">
        <div className="balance-card">
          <div className="card-overline">NET BALANCE <span className="live-dot" /> {dashboardRange === 'all' ? 'ALL TIME' : 'SELECTED PERIOD'}</div>
          <h2>{money(dashboardIncome - dashboardExpenses)}</h2>
          <p>{dashboardIncome >= dashboardExpenses ? 'You’re keeping more than you spend.' : 'Recorded expenses are above income for this period.'}</p>
          <div className="balance-meta">
            <span>↑ {money(dashboardIncome)} income</span>
            <span>↓ {money(dashboardExpenses)} expenses</span>
          </div>
          <div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" />
        </div>
        <div className="quick-actions-card">
          <div className="card-title-row"><div><div className="eyebrow">SHORTCUTS</div><h3>Quick actions</h3></div><span className="card-symbol">✦</span></div>
          <div className="quick-actions">
            <button onClick={() => openTransaction()}><span>＋</span><strong>Add transaction</strong><small>Record income or expense</small></button>
            <button onClick={() => csvInput.current?.click()}><span>⇧</span><strong>Import CSV</strong><small>Bring in a statement</small></button>
            <button onClick={() => setModal('paste')}><span>◫</span><strong>Paste Phone/GPay</strong><small>Import SMS or notification text</small></button>
          </div>
          <input ref={csvInput} className="visually-hidden" type="file" accept=".csv,text/csv" onChange={handleCsvFile} />
        </div>
      </section>
      <section className="stats-grid">
        <div className="stat-card"><div className="stat-top"><span>Income</span><span className="stat-icon positive">↗</span></div><strong>{money(dashboardIncome)}</strong><small>For selected period</small></div>
        <div className="stat-card"><div className="stat-top"><span>Expenses</span><span className="stat-icon negative">↘</span></div><strong>{money(dashboardExpenses)}</strong><small>For selected period</small></div>
        <div className="stat-card"><div className="stat-top"><span>Savings rate</span><span className="stat-icon neutral">◉</span></div><strong>{dashboardIncome > 0 ? `${Math.round(Math.max(0, (dashboardIncome - dashboardExpenses) / dashboardIncome) * 100)}%` : '—'}</strong><small>Of recorded income</small></div>
        <div className="stat-card"><div className="stat-top"><span>Transactions</span><span className="stat-icon neutral">⇄</span></div><strong>{dashboardTransactions.length}</strong><small>In selected period</small></div>
      </section>
      {isDemoData && <div className="demo-banner"><span>ⓘ</span> Showing clearly labeled sample transactions and starter budgets. Add your own or import a CSV to personalize this view.</div>}
      <section className="dashboard-columns">
        <div className="panel chart-panel">
          <div className="panel-heading"><div><div className="eyebrow">CASH FLOW</div><h3>Income vs expenses</h3></div><div className="chart-legend"><span><i className="legend-income" />Income</span><span><i className="legend-expense" />Expenses</span></div></div>
          {monthlySeries.some((item) => item.income || item.expenses) ? <div className="bar-chart">
            {monthlySeries.map((item) => {
              const max = Math.max(...monthlySeries.map((entry) => Math.max(entry.income, entry.expenses)), 1)
              return <div className="bar-group" key={item.label}>
                <div className="bar-pair">
                  <div className="bar income-bar" style={{ height: `${Math.max(3, (item.income / max) * 100)}%` }} title={`Income ${money(item.income)}`} />
                  <div className="bar expense-bar" style={{ height: `${Math.max(3, (item.expenses / max) * 100)}%` }} title={`Expenses ${money(item.expenses)}`} />
                </div>
                <small>{item.label}</small>
              </div>
            })}
          </div> : <div className="empty-chart">Add transactions to see your monthly cash flow.</div>}
        </div>
        <div className="panel category-panel">
          <div className="panel-heading"><div><div className="eyebrow">WHERE IT GOES</div><h3>Spending by category</h3></div></div>
          {dashboardCategories.length ? dashboardCategories.slice(0, 5).map((item) => (
            <div className="category-line" key={item.category}>
              <div className="category-line-heading"><span>{item.category}</span><strong>{money(item.total)}</strong></div>
              <div className="progress-track"><div className="progress-fill" style={{ width: `${Math.min(100, item.total / Math.max(dashboardExpenses, 1) * 100)}%` }} /></div>
            </div>
          )) : <div className="empty-state compact"><span>◌</span><p>No expenses for this period yet.</p></div>}
        </div>
      </section>
      <section className="dashboard-columns lower-columns">
        <div className="panel recent-panel">
          <div className="panel-heading"><div><div className="eyebrow">LATEST ACTIVITY</div><h3>Recent transactions</h3></div><button className="text-btn" onClick={() => setActivePage('Transactions')}>View all <span>→</span></button></div>
          {allTransactions.length ? renderTransactionRows([...allTransactions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5), false) : <div className="empty-state"><span>⇄</span><h4>No transactions yet</h4><p>Add your first transaction to see it here.</p><button className="primary-btn" onClick={() => openTransaction()}>Add transaction</button></div>}
        </div>
        <div className="panel budget-preview">
          <div className="panel-heading"><div><div className="eyebrow">STAY ON TRACK</div><h3>Monthly budgets</h3></div><button className="text-btn" onClick={() => setActivePage('Budgets')}>Manage <span>→</span></button></div>
          {budgets.length ? budgets.slice(0, 4).map((item) => {
            const stats = budgetStats(item.category)
            return <div className="budget-mini" key={item.category}>
              <div className="category-line-heading"><span>{item.category}</span><small>{money(stats.spent)} / {money(item.limit)}</small></div>
              <div className="progress-track"><div className={`progress-fill ${stats.percent >= 100 ? 'over-budget' : ''}`} style={{ width: `${Math.min(100, stats.percent)}%` }} /></div>
            </div>
          }) : <div className="empty-state compact"><p>No budgets set up yet.</p><button className="text-btn" onClick={() => setActivePage('Budgets')}>Create a budget →</button></div>}
        </div>
      </section>
    </>
  )

  const renderTransactions = () => (
    <>
      <section className="page-intro"><div><div className="eyebrow">YOUR MONEY, ORGANIZED</div><h2>Transactions</h2><p>Search, filter, and manage your income and spending.</p></div>
        <div className="heading-actions"><button className="secondary-btn" onClick={() => csvInput.current?.click()}>⇧ Import CSV</button><button className="secondary-btn" onClick={() => setModal('paste')}>◫ Paste Phone/GPay</button><button className="secondary-btn" onClick={() => exportTransactions()}>↓ Export CSV</button><button className="primary-btn" onClick={() => openTransaction()}>＋ Add transaction</button></div>
      </section>
      <section className="panel page-panel">
        <div className="filter-toolbar">
          <input className="search-field" type="search" placeholder="Search descriptions or categories" value={searchText} onChange={(event) => { setSearchText(event.target.value); setPage(1) }} />
          <select value={filterType} onChange={(event) => { setFilterType(event.target.value); setPage(1) }} aria-label="Filter by transaction type"><option>All</option><option>Income</option><option>Expense</option></select>
          <select value={filterCategory} onChange={(event) => { setFilterCategory(event.target.value); setPage(1) }} aria-label="Filter by category"><option value="All">All categories</option>{[...new Set(allTransactions.map((item) => item.category))].sort().map((category) => <option key={category}>{category}</option>)}</select>
          <select value={sortBy} onChange={(event) => setSortBy(event.target.value)} aria-label="Sort transactions"><option value="date-newest">Newest first</option><option value="date-oldest">Oldest first</option><option value="amount-high">Amount: high to low</option><option value="amount-low">Amount: low to high</option><option value="name">Description A–Z</option></select>
        </div>
        <details className="advanced-filters"><summary>More filters <span>⌄</span></summary>
          <div className="filter-toolbar advanced-filter-row">
            <label>From <input type="date" value={filterStart} onChange={(event) => { setFilterStart(event.target.value); setPage(1) }} /></label>
            <label>To <input type="date" value={filterEnd} onChange={(event) => { setFilterEnd(event.target.value); setPage(1) }} /></label>
            <label>Min amount <input type="number" min="0" placeholder="Any" value={minAmount} onChange={(event) => { setMinAmount(event.target.value); setPage(1) }} /></label>
            <label>Max amount <input type="number" min="0" placeholder="Any" value={maxAmount} onChange={(event) => { setMaxAmount(event.target.value); setPage(1) }} /></label>
            <button className="text-btn" onClick={() => { setFilterStart(''); setFilterEnd(''); setMinAmount(''); setMaxAmount(''); setPage(1) }}>Clear filters</button>
          </div>
        </details>
        {filteredTransactions.length ? <div className="transaction-list">{renderTransactionRows(pagedTransactions)}
          <div className="pagination"><span>{filteredTransactions.length} transaction{filteredTransactions.length === 1 ? '' : 's'} · Page {page} of {pageCount}</span><div><button disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))}>← Previous</button><button disabled={page >= pageCount} onClick={() => setPage((value) => Math.min(pageCount, value + 1))}>Next →</button></div></div>
        </div> : <div className="empty-state"><span>⇄</span><h4>No transactions found</h4><p>{allTransactions.length ? 'Try adjusting your filters.' : 'Add a transaction or import a CSV to get started.'}</p>{!allTransactions.length && <button className="primary-btn" onClick={() => openTransaction()}>Add transaction</button>}</div>}
      </section>
      <input ref={csvInput} className="visually-hidden" type="file" accept=".csv,text/csv" onChange={handleCsvFile} />
      {importRows && <div className="panel import-preview">
        <div className="panel-heading"><div><div className="eyebrow">REVIEW BEFORE SAVING</div><h3>CSV import preview</h3><p>{importRows.filter((item) => item.transaction && !item.duplicate).length} new transactions · {importRows.filter((item) => !item.transaction || item.duplicate).length} skipped</p></div><button className="icon-btn" onClick={() => setImportRows(null)} aria-label="Cancel import">×</button></div>
        <div className="table-scroll"><table><thead><tr><th>Description</th><th>Category</th><th>Date</th><th>Type</th><th>Amount</th><th>Status</th></tr></thead><tbody>
          {importRows.slice(0, 50).map((item, index) => <tr key={`${index}-${item.transaction?.name ?? 'invalid'}`}><td>{item.transaction?.name ?? '—'}</td><td>{item.transaction?.category ?? '—'}</td><td>{item.transaction?.date ?? '—'}</td><td>{item.transaction?.type ?? '—'}</td><td>{item.transaction ? money(item.transaction.amount) : '—'}</td><td>{item.reason ? <span className="status-tag muted">{item.reason}</span> : <span className="status-tag good">Ready</span>}</td></tr>)}
        </tbody></table></div>
        {importRows.length > 50 && <p className="muted-copy">Showing the first 50 of {importRows.length} preview rows.</p>}
        <div className="panel-actions"><button className="secondary-btn" onClick={() => setImportRows(null)}>Cancel</button><button className="primary-btn" disabled={!importRows.some((item) => item.transaction && !item.duplicate)} onClick={confirmImport}>Import valid transactions</button></div>
      </div>}
    </>
  )

  const renderBudgets = () => (
    <>
      <section className="page-intro"><div><div className="eyebrow">PLAN WITH CONFIDENCE</div><h2>Monthly budgets</h2><p>Category limits keep your spending in view, calculated from this month’s transactions.</p></div><button className="primary-btn" onClick={() => openBudget()}>＋ Create budget</button></section>
      <section className="stats-grid budget-summary">
        <div className="stat-card"><div className="stat-top"><span>Total budgeted</span><span className="stat-icon neutral">◉</span></div><strong>{money(budgets.reduce((sum, item) => sum + item.limit, 0))}</strong><small>{budgets.length} category limits</small></div>
        <div className="stat-card"><div className="stat-top"><span>Budgeted spending</span><span className="stat-icon negative">↘</span></div><strong>{money(budgets.reduce((sum, item) => sum + budgetStats(item.category).spent, 0))}</strong><small>From this month’s transactions</small></div>
        <div className="stat-card"><div className="stat-top"><span>Available</span><span className="stat-icon positive">↗</span></div><strong>{money(budgets.reduce((sum, item) => sum + item.limit - budgetStats(item.category).spent, 0))}</strong><small>Across budgeted categories</small></div>
      </section>
      {budgets.length ? <section className="budget-grid">{budgets.map((budget) => {
        const stats = budgetStats(budget.category)
        const remaining = budget.limit - stats.spent
        return <article className="panel budget-card" key={budget.category}>
          <div className="budget-card-top"><div className="category-badge">{budget.category.slice(0, 1).toUpperCase()}</div><div className="row-actions"><button className="icon-btn" title="Edit budget" aria-label={`Edit ${budget.category} budget`} onClick={() => openBudget(budget)}>✎</button><button className="icon-btn danger" title="Delete budget" aria-label={`Delete ${budget.category} budget`} onClick={() => deleteBudget(budget.category)}>×</button></div></div>
          <h3>{budget.category}</h3><p className="muted-copy">Monthly spending limit</p>
          <div className="budget-amounts"><strong>{money(stats.spent)}</strong><span>of {money(budget.limit)}</span></div>
          <div className="progress-track tall"><div className={`progress-fill ${stats.percent >= 100 ? 'over-budget' : ''}`} style={{ width: `${Math.min(stats.percent, 100)}%` }} /></div>
          <div className={`budget-state ${stats.percent >= 100 ? 'over-state' : stats.percent >= 80 ? 'near-state' : ''}`}>
            {stats.percent >= 100 ? `Over budget by ${money(Math.abs(remaining))}` : `${money(remaining)} remaining`}
            <span>{Math.round(stats.percent)}%</span>
          </div>
          {stats.percent >= 80 && <div className="budget-warning">⚠ {stats.percent >= 100 ? 'This category is over its limit.' : 'You’re close to this category’s limit.'}</div>}
        </article>
      })}</section> : <section className="panel empty-state"><span>◉</span><h4>No budgets yet</h4><p>Create a category limit to start tracking monthly spending.</p><button className="primary-btn" onClick={() => openBudget()}>Create your first budget</button></section>}
    </>
  )

  const renderAnalytics = () => {
    const savingRate = reportIncome > 0 ? Math.round(Math.max(0, ((reportIncome - reportExpenses) / reportIncome) * 100)) : 0
    const previousMonth = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1)
    const previousKey = `${previousMonth.getFullYear()}-${String(previousMonth.getMonth() + 1).padStart(2, '0')}`
    const previousSpending = allTransactions.filter((item) => item.date.slice(0, 7) === previousKey && item.type === 'Expense')
      .reduce((sum, item) => sum + item.amount, 0)
    const thisMonthSpending = currentMonthTransactions.filter((item) => item.type === 'Expense')
      .reduce((sum, item) => sum + item.amount, 0)
    const comparison = previousSpending > 0 ? Math.round(((thisMonthSpending - previousSpending) / previousSpending) * 100) : null
    return <>
      <section className="page-intro"><div><div className="eyebrow">INSIGHTS FROM YOUR ACTIVITY</div><h2>Analytics & reports</h2><p>Understand your cash flow and export a report for any period.</p></div><button className="secondary-btn" onClick={exportReport}>↓ Download CSV report</button></section>
      <section className="panel report-toolbar"><div><strong>Report period</strong><small>Choose the transactions included in your report.</small></div><select value={reportRange} onChange={(event) => setReportRange(event.target.value)}><option value="week">This week</option><option value="month">This month</option><option value="lastMonth">Last month</option><option value="year">This year</option><option value="custom">Custom range</option></select>{reportRange === 'custom' && <div className="inline-range"><label>From <input type="date" value={reportStart} onChange={(event) => setReportStart(event.target.value)} /></label><label>To <input type="date" value={reportEnd} onChange={(event) => setReportEnd(event.target.value)} /></label></div>}<button className="secondary-btn" onClick={() => window.print()}>⎙ Print report</button></section>
      <section className="stats-grid">
        <div className="stat-card"><div className="stat-top"><span>Period income</span><span className="stat-icon positive">↗</span></div><strong>{money(reportIncome)}</strong><small>{reportTransactions.filter((item) => item.type === 'Income').length} transactions</small></div>
        <div className="stat-card"><div className="stat-top"><span>Period expenses</span><span className="stat-icon negative">↘</span></div><strong>{money(reportExpenses)}</strong><small>{reportTransactions.filter((item) => item.type === 'Expense').length} transactions</small></div>
        <div className="stat-card"><div className="stat-top"><span>Net savings</span><span className="stat-icon neutral">◇</span></div><strong>{money(reportIncome - reportExpenses)}</strong><small>For selected period</small></div>
        <div className="stat-card"><div className="stat-top"><span>Savings rate</span><span className="stat-icon positive">％</span></div><strong>{reportIncome > 0 ? `${savingRate}%` : '—'}</strong><small>Of recorded income</small></div>
      </section>
      <section className="dashboard-columns">
        <div className="panel chart-panel"><div className="panel-heading"><div><div className="eyebrow">LAST SIX MONTHS</div><h3>Monthly spending trends</h3></div></div>
          {monthlySeries.some((item) => item.expenses) ? <div className="bar-chart report-chart">{monthlySeries.map((item) => {
            const max = Math.max(...monthlySeries.map((entry) => entry.expenses), 1)
            return <div className="bar-group" key={item.label}><div className="bar-pair single"><div className="bar expense-bar" style={{ height: `${Math.max(3, (item.expenses / max) * 100)}%` }} title={money(item.expenses)} /></div><small>{item.label}</small></div>
          })}</div> : <div className="empty-chart">No recorded spending in the last six months.</div>}
        </div>
        <div className="panel comparison-card"><div className="eyebrow">MONTH-OVER-MONTH</div><h3>Spending comparison</h3><div className="comparison-value">{comparison === null ? '—' : `${comparison > 0 ? '+' : ''}${comparison}%`}</div><p>{comparison === null ? 'Add expenses to compare against last month.' : comparison > 0 ? `Spending is up from ${money(previousSpending)} last month.` : comparison < 0 ? `Spending is down from ${money(previousSpending)} last month.` : 'Spending is the same as last month.'}</p></div>
      </section>
      <section className="panel">
        <div className="panel-heading"><div><div className="eyebrow">CATEGORY BREAKDOWN</div><h3>Top spending categories</h3></div></div>
        {reportCategories.length ? <div className="report-category-grid">{reportCategories.map((item, index) => <div className="report-category" key={item.category}><span className={`rank rank-${index + 1}`}>{String(index + 1).padStart(2, '0')}</span><div><strong>{item.category}</strong><div className="progress-track"><div className="progress-fill" style={{ width: `${Math.min(100, item.total / Math.max(reportExpenses, 1) * 100)}%` }} /></div></div><strong>{money(item.total)}</strong></div>)}</div> : <div className="empty-state compact"><p>No category expenses in this reporting period.</p></div>}
      </section>
      <div className="print-only report-print-heading"><h1>FinPilot · Financial report</h1><p>{reportBounds.start || 'All dates'} to {reportBounds.end || 'Today'} · generated {localDate()}</p></div>
    </>
  }

  const renderInsights = () => {
    const top = allCategoryTotals[0]
    const rate = monthIncome > 0 ? Math.round(Math.max(0, (monthIncome - monthExpenses) / monthIncome * 100)) : 0
    return <>
      <section className="page-intro"><div><div className="eyebrow">PRIVATE, ON-DEVICE ANALYSIS</div><h2>AI insights</h2><p>Helpful observations based only on transactions saved in this browser.</p></div><span className="local-badge"><span /> Rule-based · No API connected</span></section>
      <section className="insight-highlight"><div className="insight-star">✧</div><div><div className="eyebrow">YOUR MONTHLY SNAPSHOT</div><h3>{balance >= 0 ? 'A positive balance is a good foundation.' : 'Your outflow is above your recorded income.'}</h3><p>This month, you’ve recorded <strong>{money(monthIncome)}</strong> in income and <strong>{money(monthExpenses)}</strong> in expenses. Your savings rate is {rate}% based on recorded entries.</p></div></section>
      <section className="insight-grid">
        <article className="panel insight-card"><div className="insight-card-icon">⌁</div><div className="eyebrow">SPENDING PATTERN</div><h3>{top ? `${top.category} leads your spending` : 'No spending patterns yet'}</h3><p>{top ? `${money(top.total)} is recorded in ${top.category} across all transactions. Comparing this category month to month can help spot changes.` : 'Once you record expenses, this space will highlight your top categories.'}</p></article>
        <article className="panel insight-card"><div className="insight-card-icon">◉</div><div className="eyebrow">BUDGET CHECK</div><h3>{budgets.length ? `${budgets.filter((item) => budgetStats(item.category).percent >= 100).length} budgets over limit` : 'Try a category budget'}</h3><p>{budgets.length ? `${budgets.filter((item) => budgetStats(item.category).percent >= 80 && budgetStats(item.category).percent < 100).length} more ${budgets.length === 1 ? 'is' : 'are'} nearing their limits this month.` : 'Set a monthly category limit to make your spending plan easier to follow.'}</p><button className="text-btn" onClick={() => setActivePage('Budgets')}>Review budgets →</button></article>
        <article className="panel insight-card"><div className="insight-card-icon">◇</div><div className="eyebrow">SAVING SUGGESTION</div><h3>Make progress visible</h3><p>{monthIncome > monthExpenses && monthIncome > 0 ? `Your recorded surplus this month is ${money(monthIncome - monthExpenses)}. Consider assigning a portion to a specific goal.` : 'A small, regular savings target can help build a habit. Add a goal to track progress.'}</p><button className="text-btn" onClick={() => setActivePage('Savings Goals')}>View savings goals →</button></article>
      </section>
      <section className="panel assistant-panel">
        <div className="panel-heading"><div><div className="eyebrow">FINPILOT MONEY GUIDE</div><h3>Ask about your finances</h3><p>Responses are generated locally from your saved data; this is not financial advice.</p></div><span className="assistant-mark">✧</span></div>
        <div className="suggested-questions"><span>Try asking</span>{['Where am I spending the most?', 'How are my budgets doing?', 'How can I save more?'].map((question) => <button key={question} onClick={() => askAssistant(question)}>{question}</button>)}</div>
        {chatMessages.length > 0 && <div className="chat-log">{chatMessages.map((message, index) => <div className={`chat-message ${message.role}`} key={`${index}-${message.role}`}><span>{message.role === 'user' ? 'You' : 'FinPilot'}</span><p>{message.text}</p></div>)}
          {chatLoading && <div className="chat-message assistant"><span>FinPilot</span><p className="typing-indicator"><i /><i /><i /> Analyzing your local data…</p></div>}</div>}
        <form className="chat-form" onSubmit={(event) => { event.preventDefault(); askAssistant() }}><input aria-label="Ask FinPilot" value={chatInput} onChange={(event) => setChatInput(event.target.value)} placeholder="Ask a question about spending, budgets, or savings…" /><button className="primary-btn" type="submit" disabled={!chatInput.trim() || chatLoading}>Ask <span>→</span></button></form>
      </section>
    </>
  }

  const renderGoals = () => <>
    <section className="page-intro"><div><div className="eyebrow">MAKE PLANS THAT FEEL POSSIBLE</div><h2>Savings goals</h2><p>Track progress toward the things you’re saving for.</p></div><button className="primary-btn" onClick={() => openGoal()}>＋ Create goal</button></section>
    {goals.length ? <section className="goal-grid">{goals.map((goal) => {
      const percent = Math.min(100, goal.current / goal.target * 100)
      return <article className="panel goal-card" key={goal.id}><div className="goal-top"><div className="goal-symbol">◎</div><div className="row-actions"><button className="icon-btn" title="Edit goal" onClick={() => openGoal(goal)}>✎</button><button className="icon-btn danger" title="Delete goal" onClick={() => deleteGoal(goal)}>×</button></div></div><div className="eyebrow">SAVINGS GOAL</div><h3>{goal.name}</h3><p className="muted-copy">Target date · {goal.deadline}</p><div className="goal-amounts"><strong>{money(goal.current)}</strong><span>of {money(goal.target)}</span></div><div className="progress-track tall"><div className="progress-fill" style={{ width: `${percent}%` }} /></div><div className="goal-progress-label"><span>{Math.round(percent)}% complete</span><span>{money(Math.max(0, goal.target - goal.current))} to go</span></div><button className="secondary-btn full-width" onClick={() => openContribution(goal)}>＋ Add contribution</button>{percent >= 100 && <div className="goal-complete">✦ Goal complete — congratulations!</div>}</article>
    })}</section> : <section className="panel empty-state"><span>◎</span><h4>Give your savings a destination</h4><p>Create a goal and track each contribution as you make progress.</p><button className="primary-btn" onClick={() => openGoal()}>Create your first goal</button></section>}
  </>

  const renderRecurring = () => <>
    <section className="page-intro"><div><div className="eyebrow">KEEP AN EYE ON WHAT’S COMING UP</div><h2>Recurring transactions</h2><p>Manage subscriptions and regular income. Transactions are only recorded when you choose “Mark paid”.</p></div><button className="primary-btn" onClick={() => openRecurring()}>＋ Add recurring</button></section>
    <section className="panel recurring-note"><span>ⓘ</span><p>FinPilot does not automatically create transactions or connect to financial accounts. Due dates and amounts are stored only in this browser.</p></section>
    {recurring.length ? <section className="panel"><div className="panel-heading"><div><div className="eyebrow">YOUR SCHEDULE</div><h3>Upcoming and recurring</h3></div></div><div className="transaction-list">{[...recurring].sort((a, b) => a.nextDate.localeCompare(b.nextDate)).map((item) => <div className="recurring-row" key={item.id}><div className="transaction-icon icon-recurring">↻</div><div className="transaction-details"><strong>{item.name}</strong><small>{item.category} · {item.frequency.toLowerCase()} · Next {item.nextDate}{item.lastPaidDate ? ` · Last recorded ${item.lastPaidDate}` : ''}</small></div><strong className={item.type === 'Income' ? 'income-text' : 'expense-text'}>{item.type === 'Income' ? '+' : '−'}{money(item.amount)}</strong><button className="secondary-btn compact-btn" onClick={() => markRecurringPaid(item)}>Mark paid</button><div className="row-actions"><button className="icon-btn" title="Edit recurring transaction" onClick={() => openRecurring(item)}>✎</button><button className="icon-btn danger" title="Delete recurring transaction" onClick={() => deleteRecurring(item)}>×</button></div></div>)}</div></section> : <section className="panel empty-state"><span>↻</span><h4>No recurring items yet</h4><p>Track regular bills, subscriptions, or income in one place.</p><button className="primary-btn" onClick={() => openRecurring()}>Add a recurring item</button></section>}
  </>

  const renderNotifications = () => <>
    <section className="page-intro"><div><div className="eyebrow">YOUR LOCAL FINANCIAL REMINDERS</div><h2>Notifications</h2><p>Budget, goal, and upcoming-payment reminders generated from this browser’s data.</p></div><div className="heading-actions"><button className="secondary-btn" onClick={markAllRead}>Mark all read</button><button className="text-btn" onClick={clearNotifications}>Clear notifications</button></div></section>
    <section className="panel notification-list">{notifications.length ? notifications.map((item) => <article className={`notification-item ${item.kind} ${readNotices.includes(item.id) ? 'is-read' : ''}`} key={item.id}><div className="notification-icon">{item.kind === 'warning' ? '!' : item.kind === 'success' ? '✓' : '↻'}</div><div><strong>{item.title}</strong><p>{item.message}</p><small>Generated from your local data</small></div>{!readNotices.includes(item.id) && <button className="text-btn" onClick={() => markRead(item.id)}>Mark read</button>}</article>) : <div className="empty-state"><span>♧</span><h4>You’re all caught up</h4><p>New local reminders will appear here when budgets, goals, or recurring dates need attention.</p></div>}</section>
  </>

  const renderSettings = () => <>
    <section className="page-intro"><div><div className="eyebrow">YOUR EXPERIENCE, YOUR CHOICE</div><h2>Settings</h2><p>Manage your profile, appearance, and private data.</p></div></section>
    <section className="settings-grid">
      <div className="panel settings-panel"><div className="panel-heading"><div><div className="eyebrow">PROFILE</div><h3>Personal preferences</h3></div><span className="settings-icon">◉</span></div>
        <form className="settings-form" onSubmit={(event) => { event.preventDefault(); showNotice('Profile preferences saved locally.') }}>
          <label>Display name<input value={profile.displayName} onChange={(event) => setProfile((previous) => ({ ...previous, displayName: event.target.value }))} placeholder="Your name" maxLength={60} /></label>
          <label>Display currency<select value={profile.currency} onChange={(event) => setProfile((previous) => ({ ...previous, currency: event.target.value }))}>{currencies.map((currency) => <option key={currency} value={currency}>{currency}</option>)}</select></label>
          <button className="primary-btn" type="submit">Save preferences</button>
        </form>
      </div>
      <div className="panel settings-panel"><div className="panel-heading"><div><div className="eyebrow">APPEARANCE</div><h3>Theme</h3></div><span className="settings-icon">◐</span></div><p className="muted-copy">Choose the look that works best for you.</p><div className="theme-picker"><button className={theme === 'light' ? 'theme-choice selected' : 'theme-choice'} onClick={() => setTheme('light')}><span className="theme-preview light-preview">☼</span><strong>Light</strong></button><button className={theme === 'dark' ? 'theme-choice selected' : 'theme-choice'} onClick={() => setTheme('dark')}><span className="theme-preview dark-preview">☾</span><strong>Dark</strong></button></div></div>
      <div className="panel settings-panel"><div className="panel-heading"><div><div className="eyebrow">PHONE NOTIFICATIONS</div><h3>PhonePe / Google Pay sync</h3></div><span className="settings-icon">◫</span></div><p className="muted-copy">{phoneSyncStatus === 'connected' ? 'Connected to your signed-in account. New transactions from the Android companion app appear here.' : phoneSyncStatus === 'connecting' ? 'Connecting to your phone transaction sync…' : phoneSyncStatus === 'error' ? 'Phone sync setup is incomplete. Check your Firestore database and security rules.' : 'Sign in to sync read-only transaction notifications from your Android phone.'}</p>{phoneSyncError && <p className="form-hint">{phoneSyncError}</p>}<p className="form-hint">Only new transaction notifications are imported. Old history still needs manual import. FinPilot never reads SMS, asks for UPI PIN/OTP, or initiates payments.</p><div className="settings-actions"><button className="primary-btn" onClick={() => setModal('phone-connect')}>Connect phone</button></div></div>
      <div className="panel settings-panel privacy-panel"><div className="panel-heading"><div><div className="eyebrow">YOUR DATA</div><h3>Private by design</h3></div><span className="settings-icon">⌑</span></div><p>Budgets, goals, and profile preferences stay in this browser. Transactions received from the Android companion are stored in your Firebase account and synced to signed-in FinPilot sessions.</p><div className="privacy-points"><span>✓ No bank connection</span><span>✓ No UPI PIN/OTP collected</span><span>✓ Android notification permission required</span></div></div>
      <div className="panel settings-panel"><div className="panel-heading"><div><div className="eyebrow">BACKUP & RESTORE</div><h3>Take your data with you</h3></div><span className="settings-icon">⇧</span></div><p className="muted-copy">Create a private JSON backup or restore a previous FinPilot backup.</p><div className="settings-actions"><button className="secondary-btn" onClick={downloadBackup}>↓ Download JSON backup</button><button className="secondary-btn" onClick={() => restoreInput.current?.click()}>↑ Restore backup</button><button className="secondary-btn" onClick={exportAllCsv}>↓ Export all as CSV</button></div><input ref={restoreInput} className="visually-hidden" type="file" accept=".json,application/json" onChange={restoreBackup} /></div>
      <div className="panel settings-panel danger-zone"><div className="panel-heading"><div><div className="eyebrow">IRREVERSIBLE</div><h3>Reset application data</h3></div><span className="settings-icon">!</span></div><p>Remove transactions, budgets, goals, recurring entries, and profile preferences stored by FinPilot in this browser.</p><button className="danger-btn" onClick={resetData}>Reset all local data</button></div>
    </section>
  </>

  if (!authReady) {
    return <main className="auth-page"><div className="auth-loading"><span className="auth-spinner" /> Checking your sign-in…</div></main>
  }

  if (!authUser) {
    return <AuthScreen provider={firebaseAuth} onAuthenticated={handleAuthenticated} />
  }

  return (
    <div className="app-shell" data-theme={theme}>
      <aside className="sidebar">
        <div className="brand"><div className="brand-mark">F</div><div><strong>finpilot</strong><small>PERSONAL FINANCE</small></div></div>
        <div className="menu-label">WORKSPACE</div>
        <nav className="main-nav" aria-label="Main navigation">
          {menu.map((item) => <button key={item.name} className={`nav-item ${activePage === item.name ? 'active' : ''}`} onClick={() => setActivePage(item.name)}>
            <span className="nav-icon">{item.icon}</span><span>{item.name}</span>
            {item.name === 'Notifications' && unreadCount > 0 && <span className="nav-count">{unreadCount}</span>}
          </button>)}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-tip"><div className="tip-spark">✦</div><strong>A clearer view of your money.</strong><p>Your finances, organized in one private place.</p><button onClick={() => setActivePage('AI Insights')}>Explore insights <span>→</span></button></div>
          <div className="account-chip"><div className="avatar">{(profile.displayName.trim()[0] || 'F').toUpperCase()}</div><div><strong>{profile.displayName || 'Your profile'}</strong><small>{authUser.email}</small></div><button className="icon-btn" onClick={() => setActivePage('Settings')} aria-label="Open settings">···</button></div>
        </div>
      </aside>
      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumb"><span>Workspace</span><b>/</b><strong>{activePage}</strong></div>
          <div className="topbar-actions"><span className="private-label"><i /> Private workspace</span><button className="theme-toggle" onClick={() => setTheme((value) => value === 'light' ? 'dark' : 'light')} aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}>{theme === 'light' ? '☾' : '☼'}</button><button className="notification-button" onClick={() => setActivePage('Notifications')} aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ''}`}>♧{unreadCount > 0 && <i>{unreadCount}</i>}</button><button className="avatar top-avatar" onClick={() => setActivePage('Settings')} aria-label="Open profile settings">{(profile.displayName.trim()[0] || 'F').toUpperCase()}</button><button className="logout-button" onClick={() => void signOut()} aria-label="Sign out"><span>↪</span><span>Sign out</span></button></div>
        </header>
        <div className="content-wrap">
          {activePage === 'Dashboard' && renderDashboard()}
          {activePage === 'Transactions' && renderTransactions()}
          {activePage === 'Budgets' && renderBudgets()}
          {activePage === 'Analytics' && renderAnalytics()}
          {activePage === 'AI Insights' && renderInsights()}
          {activePage === 'Savings Goals' && renderGoals()}
          {activePage === 'Recurring' && renderRecurring()}
          {activePage === 'Notifications' && renderNotifications()}
          {activePage === 'Settings' && renderSettings()}
        </div>
        <footer className="app-footer"><span>FinPilot · Personal finance, thoughtfully managed.</span><span>Stored privately on this device</span></footer>
      </main>

      {modal && <div className="modal-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) closeModal() }}>
        <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
          <div className="panel-heading"><div><div className="eyebrow">FINPILOT</div><h2 id="modal-title">{modal === 'transaction' ? editingTransaction ? 'Edit transaction' : 'Add transaction' : modal === 'budget' ? 'Monthly budget' : modal === 'goal' ? editingGoal ? 'Edit savings goal' : 'Create savings goal' : modal === 'contribution' ? 'Add contribution' : modal === 'paste' ? 'Import from PhonePe / GPay' : modal === 'phone-connect' ? 'Connect your phone' : editingRecurring ? 'Edit recurring item' : 'Add recurring item'}</h2></div><button className="icon-btn modal-close" onClick={closeModal} aria-label="Close dialog">×</button></div>
          {modal === 'phone-connect' && <div className="form-grid">
            <p>Connect PhonePe or Google Pay through the FinPilot Android companion. It reads only supported payment notifications after you enable Android Notification Access.</p>
            <ol>
              <li>Install and open the FinPilot Phone Android companion.</li>
              <li>Sign in with the same FinPilot account used on this website.</li>
              <li>Tap <strong>Enable notification access</strong> in the companion and allow FinPilot in Android settings.</li>
              <li>Keep transaction notifications enabled in PhonePe or Google Pay.</li>
            </ol>
            <p className="form-hint">Only future notifications sync; old history must be imported manually. This repository does not yet include a downloadable APK, so the Android companion must first be built and installed. FinPilot never reads SMS, asks for a UPI PIN/OTP, or initiates payments.</p>
            <div className="panel-actions"><button type="button" className="secondary-btn" onClick={closeModal}>Close</button><button type="button" className="primary-btn" onClick={openPhoneCompanion}>Open Android companion</button></div>
          </div>}
          {modal === 'paste' && <form className="form-grid" onSubmit={previewPastedTransactions}>
            <p className="form-hint">Paste copied SMS or notification text. Separate multiple messages with a blank line. FinPilot will prepare a preview before anything is saved.</p>
            <label>PhonePe / GPay text<textarea required rows={9} value={pastedTransactions} onChange={(event) => setPastedTransactions(event.target.value)} placeholder={'Example:\nPaid ₹250 to Swiggy using GPay on 01/12/2026.\n\nReceived ₹5,000 from Rahul via PhonePe today.'} /></label>
            <p className="form-hint">Nothing is sent automatically. Do not paste PINs, OTPs, passwords, or card details.</p>
            <div className="panel-actions"><button type="button" className="secondary-btn" onClick={closeModal}>Cancel</button><button type="submit" className="primary-btn">Preview transactions</button></div>
          </form>}
          {modal === 'transaction' && <form className="form-grid" onSubmit={saveTransaction}>
            <div className="type-selector"><button type="button" className={transactionForm.type === 'Expense' ? 'type-active' : ''} onClick={() => setTransactionForm((previous) => ({ ...previous, type: 'Expense', category: expenseCategories[0] }))}>↘ Expense</button><button type="button" className={transactionForm.type === 'Income' ? 'type-active income-type' : ''} onClick={() => setTransactionForm((previous) => ({ ...previous, type: 'Income', category: incomeCategories[0] }))}>↗ Income</button></div>
            <label>Description<input required maxLength={100} value={transactionForm.name} onChange={(event) => setTransactionForm((previous) => ({ ...previous, name: event.target.value }))} placeholder="e.g. Grocery shopping" /></label>
            <label>Amount ({profile.currency})<input required type="number" min="0.01" step="0.01" value={transactionForm.amount} onChange={(event) => setTransactionForm((previous) => ({ ...previous, amount: event.target.value }))} placeholder="0.00" /></label>
            <label>Category<select value={transactionForm.category} onChange={(event) => setTransactionForm((previous) => ({ ...previous, category: event.target.value }))}>{(transactionForm.type === 'Income' ? incomeCategories : expenseCategories).map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Date<input required type="date" value={transactionForm.date} onChange={(event) => setTransactionForm((previous) => ({ ...previous, date: event.target.value }))} /></label>
            <div className="panel-actions"><button type="button" className="secondary-btn" onClick={closeModal}>Cancel</button><button type="submit" className="primary-btn">{editingTransaction ? 'Save changes' : 'Save transaction'}</button></div>
          </form>}
          {modal === 'budget' && <form className="form-grid" onSubmit={saveBudget}>
            <label>Category<select value={budgetForm.category} onChange={(event) => setBudgetForm((previous) => ({ ...previous, category: event.target.value }))}><option value="">Choose category</option>{[...new Set([...expenseCategories, ...allTransactions.filter((item) => item.type === 'Expense').map((item) => item.category), ...budgets.map((item) => item.category)])].map((item) => <option key={item}>{item}</option>)}</select></label>
            <label>Monthly limit ({profile.currency})<input required type="number" min="0.01" step="0.01" value={budgetForm.limit} onChange={(event) => setBudgetForm((previous) => ({ ...previous, limit: event.target.value }))} placeholder="0.00" /></label>
            <p className="form-hint">Spending is calculated from expense transactions dated in the current month.</p>
            <div className="panel-actions"><button type="button" className="secondary-btn" onClick={closeModal}>Cancel</button><button type="submit" className="primary-btn">Save budget</button></div>
          </form>}
          {modal === 'goal' && <form className="form-grid" onSubmit={saveGoal}>
            <label>Goal name<input required maxLength={80} value={goalForm.name} onChange={(event) => setGoalForm((previous) => ({ ...previous, name: event.target.value }))} placeholder="e.g. Emergency fund" /></label>
            <label>Target amount ({profile.currency})<input required type="number" min="0.01" step="0.01" value={goalForm.target} onChange={(event) => setGoalForm((previous) => ({ ...previous, target: event.target.value }))} /></label>
            <label>Already saved ({profile.currency})<input required type="number" min="0" step="0.01" value={goalForm.current} onChange={(event) => setGoalForm((previous) => ({ ...previous, current: event.target.value }))} /></label>
            <label>Target date<input required type="date" value={goalForm.deadline} onChange={(event) => setGoalForm((previous) => ({ ...previous, deadline: event.target.value }))} /></label>
            <div className="panel-actions"><button type="button" className="secondary-btn" onClick={closeModal}>Cancel</button><button type="submit" className="primary-btn">Save goal</button></div>
          </form>}
          {modal === 'contribution' && <form className="form-grid" onSubmit={saveContribution}>
            <p className="form-hint">Add to <strong>{contributionGoal?.name}</strong>. This updates goal progress only; it does not create a transaction.</p>
            <label>Contribution ({profile.currency})<input required autoFocus type="number" min="0.01" step="0.01" value={contributionAmount} onChange={(event) => setContributionAmount(event.target.value)} placeholder="0.00" /></label>
            <div className="panel-actions"><button type="button" className="secondary-btn" onClick={closeModal}>Cancel</button><button type="submit" className="primary-btn">Add contribution</button></div>
          </form>}
          {modal === 'recurring' && <form className="form-grid" onSubmit={saveRecurring}>
            <div className="type-selector"><button type="button" className={recurringForm.type === 'Expense' ? 'type-active' : ''} onClick={() => setRecurringForm((previous) => ({ ...previous, type: 'Expense' }))}>↘ Expense</button><button type="button" className={recurringForm.type === 'Income' ? 'type-active income-type' : ''} onClick={() => setRecurringForm((previous) => ({ ...previous, type: 'Income' }))}>↗ Income</button></div>
            <label>Description<input required maxLength={100} value={recurringForm.name} onChange={(event) => setRecurringForm((previous) => ({ ...previous, name: event.target.value }))} placeholder="e.g. Internet subscription" /></label>
            <label>Amount ({profile.currency})<input required type="number" min="0.01" step="0.01" value={recurringForm.amount} onChange={(event) => setRecurringForm((previous) => ({ ...previous, amount: event.target.value }))} /></label>
            <label>Category<input required maxLength={50} value={recurringForm.category} onChange={(event) => setRecurringForm((previous) => ({ ...previous, category: event.target.value }))} /></label>
            <label>Frequency<select value={recurringForm.frequency} onChange={(event) => setRecurringForm((previous) => ({ ...previous, frequency: event.target.value as Frequency }))}><option>Weekly</option><option>Monthly</option><option>Yearly</option></select></label>
            <label>Next due date<input required type="date" value={recurringForm.nextDate} onChange={(event) => setRecurringForm((previous) => ({ ...previous, nextDate: event.target.value }))} /></label>
            <p className="form-hint">FinPilot will never automatically create a transaction or payment.</p>
            <div className="panel-actions"><button type="button" className="secondary-btn" onClick={closeModal}>Cancel</button><button type="submit" className="primary-btn">Save recurring item</button></div>
          </form>}
        </section>
      </div>}
      {notice && <div className="toast" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss message">×</button></div>}
    </div>
  )
}

export default App
