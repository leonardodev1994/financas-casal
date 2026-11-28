import { useMemo, useState, type FormEvent } from 'react'
import './App.css'

type TransactionKind = 'income' | 'expense'
type Tab = 'overview' | 'transactions' | 'commitments'

type Transaction = {
  id: string
  kind: TransactionKind
  description: string
  category: string
  amountCents: number
  date: string
}

type Commitment = {
  id: string
  name: string
  amountCents: number
  dueDay: number
  startMonth: string
  endDate: string
  paidMonths: string[]
}

type AppData = {
  transactions: Transaction[]
  commitments: Commitment[]
}

const STORAGE_KEY = 'nosso-dinheiro-v1'
const incomeCategories = ['Salário', 'Retirada', 'Outra entrada']
const expenseCategories = [
  'Alimentação',
  'Casa',
  'Transporte',
  'Saúde',
  'Lazer',
  'Dívida',
  'Outros',
]

const emptyData: AppData = { transactions: [], commitments: [] }

function localDateString(date = new Date()) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

function monthString(date = new Date()) {
  return localDateString(date).slice(0, 7)
}

function formatCurrency(cents: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(cents / 100)
}

function formatDate(date: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: 'short',
  }).format(new Date(`${date}T12:00:00`))
}

function parseAmount(value: string) {
  const amount = Number(value.replace(',', '.'))
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0
}

function createId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

function isAppData(value: unknown): value is AppData {
  if (!value || typeof value !== 'object') return false
  const data = value as Record<string, unknown>
  return Array.isArray(data.transactions) && Array.isArray(data.commitments)
}

function readData(): AppData {
  const saved = localStorage.getItem(STORAGE_KEY)
  if (!saved) return emptyData
  const parsed: unknown = JSON.parse(saved)
  return isAppData(parsed) ? parsed : emptyData
}

function App() {
  const [today] = useState(() => new Date())
  const [initialState] = useState(() => {
    try {
      return { data: readData(), storageError: false }
    } catch {
      return { data: emptyData, storageError: true }
    }
  })
  const [data, setData] = useState<AppData>(initialState.data)
  const [storageError, setStorageError] = useState(initialState.storageError)
  const [activeTab, setActiveTab] = useState<Tab>('overview')
  const [transactionModal, setTransactionModal] = useState(false)
  const [commitmentModal, setCommitmentModal] = useState(false)
  const [transactionKind, setTransactionKind] = useState<TransactionKind>('expense')

  const currentMonth = monthString(today)
  const monthLabel = new Intl.DateTimeFormat('pt-BR', {
    month: 'long',
    year: 'numeric',
  }).format(today)

  function persistData(nextData: AppData) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(nextData))
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
    setData(nextData)
  }

  const monthTransactions = useMemo(
    () => data.transactions.filter((item) => item.date.startsWith(currentMonth)),
    [currentMonth, data.transactions],
  )

  const totals = useMemo(() => {
    const income = monthTransactions
      .filter((item) => item.kind === 'income')
      .reduce((sum, item) => sum + item.amountCents, 0)
    const expenses = monthTransactions
      .filter((item) => item.kind === 'expense')
      .reduce((sum, item) => sum + item.amountCents, 0)
    return { income, expenses, balance: income - expenses }
  }, [monthTransactions])

  const monthCommitments = useMemo(
    () =>
      data.commitments.filter(
        (item) =>
          item.startMonth <= currentMonth &&
          (!item.endDate || item.endDate.slice(0, 7) >= currentMonth),
      ),
    [currentMonth, data.commitments],
  )

  const unpaidCommitments = monthCommitments.filter(
    (item) => !item.paidMonths.includes(currentMonth),
  )
  const committedAmount = unpaidCommitments.reduce(
    (sum, item) => sum + item.amountCents,
    0,
  )
  const estimatedAvailable = totals.balance - committedAmount
  const recentTransactions = [...monthTransactions]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 5)

  function saveTransaction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const amountCents = parseAmount(String(form.get('amount') ?? ''))
    const description = String(form.get('description') ?? '').trim()
    if (amountCents <= 0 || !description) return

    const kind = String(form.get('kind')) as TransactionKind
    const transaction: Transaction = {
      id: createId(),
      kind,
      description,
      category: String(form.get('category')),
      amountCents,
      date: String(form.get('date')),
    }
    persistData({
      ...data,
      transactions: [transaction, ...data.transactions],
    })
    setTransactionModal(false)
  }

  function saveCommitment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const amountCents = parseAmount(String(form.get('amount') ?? ''))
    const name = String(form.get('name') ?? '').trim()
    const dueDate = String(form.get('dueDate') ?? '')
    const endDate = String(form.get('endDate') ?? '')
    if (!name || amountCents <= 0 || !dueDate) return
    if (endDate && endDate < dueDate) return

    const commitment: Commitment = {
      id: createId(),
      name,
      amountCents,
      dueDay: Number(dueDate.slice(8, 10)),
      startMonth: dueDate.slice(0, 7),
      endDate,
      paidMonths: [],
    }
    persistData({
      ...data,
      commitments: [...data.commitments, commitment],
    })
    setCommitmentModal(false)
  }

  function markCommitmentPaid(commitment: Commitment) {
    if (commitment.paidMonths.includes(currentMonth)) return

    const today = localDateString()
    const transaction: Transaction = {
      id: createId(),
      kind: 'expense',
      description: commitment.name,
      category: 'Dívida',
      amountCents: commitment.amountCents,
      date: today,
    }
    persistData({
      ...data,
      transactions: [transaction, ...data.transactions],
      commitments: data.commitments.map((item) =>
        item.id === commitment.id
          ? { ...item, paidMonths: [...item.paidMonths, currentMonth] }
          : item,
      ),
    })
  }

  function showTransactionForm(kind: TransactionKind = 'expense') {
    setTransactionKind(kind)
    setTransactionModal(true)
  }

  const sortedTransactions = [...monthTransactions].sort((a, b) =>
    b.date.localeCompare(a.date),
  )

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="/" aria-label="Nosso Dinheiro, início">
          <span className="brand-mark" aria-hidden="true">
            n
          </span>
          <span>nosso dinheiro</span>
        </a>
        <div className="couple-badge">
          <span className="avatar avatar-one">V</span>
          <span className="avatar avatar-two">A</span>
          <span>Vocês dois</span>
        </div>
      </header>

      <main className="main-content">
        <div className="page-heading">
          <div>
            <p className="eyebrow">FINANÇAS DO CASAL</p>
            <h1>Olá, vocês.</h1>
            <p className="month-label">
              Acompanhem o dinheiro de <span>{monthLabel}</span>
            </p>
          </div>
          <button
            className="button button-primary desktop-add"
            onClick={() => showTransactionForm()}
          >
            <span aria-hidden="true">+</span> Novo lançamento
          </button>
        </div>

        {storageError && (
          <div className="notice notice-error" role="status">
            Não foi possível acessar o armazenamento deste aparelho. Os
            lançamentos podem não ficar salvos.
          </div>
        )}
        <div className="notice notice-info">
          <span className="notice-icon" aria-hidden="true">
            i
          </span>
          Protótipo: os dados ficam salvos apenas neste aparelho, ainda sem
          sincronização entre celulares.
        </div>

        <nav className="tab-bar" aria-label="Navegação principal">
          <button
            className={activeTab === 'overview' ? 'tab active' : 'tab'}
            onClick={() => setActiveTab('overview')}
          >
            Resumo
          </button>
          <button
            className={activeTab === 'transactions' ? 'tab active' : 'tab'}
            onClick={() => setActiveTab('transactions')}
          >
            Lançamentos
          </button>
          <button
            className={activeTab === 'commitments' ? 'tab active' : 'tab'}
            onClick={() => setActiveTab('commitments')}
          >
            Compromissos
          </button>
        </nav>

        {activeTab === 'overview' && (
          <section className="overview">
            <div className="balance-card">
              <div className="balance-copy">
                <p className="card-kicker">SALDO DO MÊS</p>
                <p className="balance-amount">{formatCurrency(totals.balance)}</p>
                <p className="balance-caption">
                  Entradas menos gastos registrados
                </p>
              </div>
              <div className="balance-art" aria-hidden="true">
                <span className="art-circle art-circle-one" />
                <span className="art-circle art-circle-two" />
                <span className="art-card">
                  <span />
                  <span />
                  <span />
                </span>
              </div>
            </div>

            <div className="stat-grid">
              <article className="stat-card">
                <span className="stat-icon income-icon" aria-hidden="true">
                  ↙
                </span>
                <div>
                  <p>Entradas</p>
                  <strong>{formatCurrency(totals.income)}</strong>
                </div>
                <button
                  className="small-add"
                  aria-label="Registrar entrada"
                  onClick={() => showTransactionForm('income')}
                >
                  +
                </button>
              </article>
              <article className="stat-card">
                <span className="stat-icon expense-icon" aria-hidden="true">
                  ↗
                </span>
                <div>
                  <p>Gastos</p>
                  <strong>{formatCurrency(totals.expenses)}</strong>
                </div>
                <button
                  className="small-add"
                  aria-label="Registrar gasto"
                  onClick={() => showTransactionForm('expense')}
                >
                  +
                </button>
              </article>
            </div>

            <section className="section-block">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">OLHO NO MÊS</p>
                  <h2>Depois dos compromissos</h2>
                </div>
                <button
                  className="text-button"
                  onClick={() => setActiveTab('commitments')}
                >
                  Ver todos
                </button>
              </div>
              <div className="available-card">
                <div className="available-info">
                  <span className="available-icon" aria-hidden="true">
                    ✓
                  </span>
                  <div>
                    <p>Disponível estimado</p>
                    <span>
                      {unpaidCommitments.length === 0
                        ? 'Nenhum compromisso pendente neste mês'
                        : `${formatCurrency(committedAmount)} em compromissos pendentes`}
                    </span>
                  </div>
                </div>
                <strong>{formatCurrency(estimatedAvailable)}</strong>
              </div>
              {monthCommitments.length > 0 && (
                <div className="commitment-preview">
                  {monthCommitments.slice(0, 3).map((item) => (
                    <div className="commitment-row" key={item.id}>
                      <span className="commitment-dot" aria-hidden="true" />
                      <span className="commitment-name">{item.name}</span>
                      <span className="commitment-date">
                        dia {item.dueDay}
                      </span>
                      <strong>{formatCurrency(item.amountCents)}</strong>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section className="section-block transactions-block">
              <div className="section-heading">
                <div>
                  <p className="eyebrow">MOVIMENTAÇÕES</p>
                  <h2>Últimos lançamentos</h2>
                </div>
                <button
                  className="text-button"
                  onClick={() => setActiveTab('transactions')}
                >
                  Ver todos
                </button>
              </div>
              {recentTransactions.length === 0 ? (
                <div className="empty-state">
                  <span className="empty-illustration" aria-hidden="true">
                    +
                  </span>
                  <div>
                    <strong>O primeiro registro é o começo</strong>
                    <p>
                      Anotem uma entrada ou um gasto para começar a entender o
                      mês.
                    </p>
                  </div>
                  <button
                    className="button button-secondary"
                    onClick={() => showTransactionForm()}
                  >
                    Registrar agora
                  </button>
                </div>
              ) : (
                <TransactionList items={recentTransactions} />
              )}
            </section>

            {monthTransactions.filter(
              (item) => item.kind === 'expense' && item.amountCents <= 2000,
            ).length >= 3 && (
              <section className="learning-card">
                <span className="learning-icon" aria-hidden="true">
                  ✦
                </span>
                <div>
                  <p className="eyebrow">UM OLHAR SOBRE OS HÁBITOS</p>
                  <h2>Os pequenos gastos também contam</h2>
                  <p>
                    Vocês registraram{' '}
                    {
                      monthTransactions.filter(
                        (item) =>
                          item.kind === 'expense' && item.amountCents <= 2000,
                      ).length
                    }{' '}
                    gastos de até R$ 20, somando{' '}
                    {formatCurrency(
                      monthTransactions
                        .filter(
                          (item) =>
                            item.kind === 'expense' &&
                            item.amountCents <= 2000,
                        )
                        .reduce((sum, item) => sum + item.amountCents, 0),
                    )}
                    .
                  </p>
                </div>
              </section>
            )}
          </section>
        )}

        {activeTab === 'transactions' && (
          <section className="section-block page-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">HISTÓRICO DO MÊS</p>
                <h2>Lançamentos</h2>
              </div>
              <button
                className="button button-primary"
                onClick={() => showTransactionForm()}
              >
                <span aria-hidden="true">+</span> Adicionar
              </button>
            </div>
            {sortedTransactions.length === 0 ? (
              <EmptyMessage text="Os lançamentos deste mês vão aparecer aqui." />
            ) : (
              <TransactionList items={sortedTransactions} />
            )}
          </section>
        )}

        {activeTab === 'commitments' && (
          <section className="section-block page-section">
            <div className="section-heading">
              <div>
                <p className="eyebrow">CONTAS E DÍVIDAS</p>
                <h2>Compromissos fixos</h2>
              </div>
              <button
                className="button button-primary"
                onClick={() => setCommitmentModal(true)}
              >
                <span aria-hidden="true">+</span> Adicionar
              </button>
            </div>
            <p className="commitment-note">
              Marcar uma conta como paga também registra o gasto no histórico.
            </p>
            {monthCommitments.length === 0 ? (
              <EmptyMessage text="Adicionem uma conta ou dívida para acompanhar o valor e quando ela termina." />
            ) : (
              <div className="commitment-list">
                {monthCommitments
                  .slice()
                  .sort((a, b) => a.dueDay - b.dueDay)
                  .map((item) => {
                    const paid = item.paidMonths.includes(currentMonth)
                    return (
                      <article className="commitment-card" key={item.id}>
                        <div className="commitment-card-icon" aria-hidden="true">
                          {paid ? '✓' : '↻'}
                        </div>
                        <div className="commitment-card-copy">
                          <strong>{item.name}</strong>
                          <span>
                            Vence dia {item.dueDay}
                            {item.endDate
                              ? ` · até ${formatDate(item.endDate)}`
                              : ' · recorrente'}
                          </span>
                        </div>
                        <div className="commitment-card-action">
                          <strong>{formatCurrency(item.amountCents)}</strong>
                          {paid ? (
                            <span className="paid-label">Pago este mês</span>
                          ) : (
                            <button
                              className="mark-paid-button"
                              onClick={() => markCommitmentPaid(item)}
                            >
                              Marcar como pago
                            </button>
                          )}
                        </div>
                      </article>
                    )
                  })}
              </div>
            )}
          </section>
        )}
      </main>

      <button
        className="mobile-add"
        aria-label="Adicionar lançamento"
        onClick={() => showTransactionForm()}
      >
        <span aria-hidden="true">+</span>
      </button>

      <footer className="app-footer">
        <span>Feito para cuidar do dinheiro juntos.</span>
        <span>Os dados ficam neste aparelho.</span>
      </footer>

      {transactionModal && (
        <Modal
          title={transactionKind === 'expense' ? 'Novo gasto' : 'Nova entrada'}
          onClose={() => setTransactionModal(false)}
        >
          <form className="form-stack" onSubmit={saveTransaction}>
            <div className="segmented-control">
              <button
                type="button"
                className={transactionKind === 'expense' ? 'selected' : ''}
                onClick={() => setTransactionKind('expense')}
              >
                Gasto
              </button>
              <button
                type="button"
                className={transactionKind === 'income' ? 'selected' : ''}
                onClick={() => setTransactionKind('income')}
              >
                Entrada
              </button>
            </div>
            <input type="hidden" name="kind" value={transactionKind} />
            <label>
              Descrição
              <input
                autoFocus
                name="description"
                placeholder={
                  transactionKind === 'expense'
                    ? 'Ex.: pão, mercado, conta de luz'
                    : 'Ex.: salário, retirada, venda'
                }
                required
                maxLength={70}
              />
            </label>
            <div className="form-row">
              <label>
                Valor
                <input
                  name="amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0,00"
                  required
                />
              </label>
              <label>
                Data
                <input
                  name="date"
                  type="date"
                  defaultValue={localDateString(today)}
                  required
                />
              </label>
            </div>
            <label>
              Categoria
              <select
                name="category"
                defaultValue={
                  transactionKind === 'expense' ? 'Alimentação' : 'Salário'
                }
                key={transactionKind}
              >
                {(transactionKind === 'expense'
                  ? expenseCategories
                  : incomeCategories
                ).map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </label>
            <p className="form-note">
              Os lançamentos serão salvos apenas neste aparelho nesta etapa.
            </p>
            <button className="button button-primary form-submit" type="submit">
              Salvar lançamento
            </button>
          </form>
        </Modal>
      )}

      {commitmentModal && (
        <Modal
          title="Novo compromisso fixo"
          onClose={() => setCommitmentModal(false)}
        >
          <form className="form-stack" onSubmit={saveCommitment}>
            <label>
              Nome da conta ou dívida
              <input
                autoFocus
                name="name"
                placeholder="Ex.: parcela do carro"
                required
                maxLength={70}
              />
            </label>
            <div className="form-row">
              <label>
                Valor mensal
                <input
                  name="amount"
                  type="number"
                  min="0.01"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0,00"
                  required
                />
              </label>
              <label>
                Próximo vencimento
                <input
                  name="dueDate"
                  type="date"
                  defaultValue={localDateString(today)}
                  required
                />
              </label>
            </div>
            <label>
              Termina em <span className="optional-label">(opcional)</span>
              <input name="endDate" type="date" />
            </label>
            <p className="form-note">
              O valor será considerado nos compromissos mensais até a data de
              término.
            </p>
            <button className="button button-primary form-submit" type="submit">
              Salvar compromisso
            </button>
          </form>
        </Modal>
      )}
    </div>
  )
}

function TransactionList({ items }: { items: Transaction[] }) {
  return (
    <div className="transaction-list">
      {items.map((item) => (
        <article className="transaction-row" key={item.id}>
          <span
            className={`transaction-icon ${item.kind}`}
            aria-hidden="true"
          >
            {item.kind === 'income' ? '↙' : '↗'}
          </span>
          <div className="transaction-copy">
            <strong>{item.description}</strong>
            <span>
              {item.category} <span className="date-divider">·</span>{' '}
              {formatDate(item.date)}
            </span>
          </div>
          <strong className={`transaction-amount ${item.kind}`}>
            {item.kind === 'income' ? '+' : '−'}
            {formatCurrency(item.amountCents)}
          </strong>
        </article>
      ))}
    </div>
  )
}

function EmptyMessage({ text }: { text: string }) {
  return (
    <div className="simple-empty">
      <span className="empty-illustration" aria-hidden="true">
        +
      </span>
      <p>{text}</p>
    </div>
  )
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
}) {
  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className="modal-panel"
        role="dialog"
        aria-modal="true"
        aria-labelledby="modal-title"
      >
        <div className="modal-heading">
          <h2 id="modal-title">{title}</h2>
          <button
            className="modal-close"
            aria-label="Fechar"
            onClick={onClose}
          >
            ×
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}

export default App
