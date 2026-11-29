import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  addCommitment,
  addTransaction,
  appwriteChannels,
  client,
  deleteCommitment,
  deleteTransaction,
  loadHouseholdData,
  updateCommitment,
  updateTransaction,
} from './appwrite'
import { emptyData, type AppData, type Commitment, type Transaction, type TransactionKind } from './types'
import './App.css'

type Tab = 'overview' | 'transactions' | 'commitments'

type AppProps = {
  teamId: string
  teamName: string
  userName: string
  onLogout: () => Promise<void>
  onInvite: (email: string) => Promise<void>
}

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

function formatMonth(month: string) {
  return new Intl.DateTimeFormat('pt-BR', {
    month: 'short',
    year: 'numeric',
  }).format(new Date(`${month}-01T12:00:00`))
}

function parseAmount(value: string) {
  const amount = Number(value.replace(',', '.'))
  return Number.isFinite(amount) ? Math.round(amount * 100) : 0
}

function errorMessage(error: unknown) {
  return error instanceof Error
    ? error.message
    : 'Não foi possível sincronizar. Verifiquem a conexão e tentem novamente.'
}

function App({ teamId, teamName, userName, onLogout, onInvite }: AppProps) {
  const [today] = useState(() => new Date())
  const [data, setData] = useState<AppData | null>(null)
  const [dataError, setDataError] = useState('')
  const [saving, setSaving] = useState(false)
  const [activeTab, setActiveTab] = useState<Tab>('overview')
  const [transactionModal, setTransactionModal] = useState(false)
  const [commitmentModal, setCommitmentModal] = useState(false)
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null)
  const [editingCommitment, setEditingCommitment] = useState<Commitment | null>(null)
  const [commitmentError, setCommitmentError] = useState('')
  const [inviteModal, setInviteModal] = useState(false)
  const [inviteError, setInviteError] = useState('')
  const [transactionKind, setTransactionKind] = useState<TransactionKind>('expense')

  const currentMonth = monthString(today)
  const monthLabel = new Intl.DateTimeFormat('pt-BR', {
    month: 'long',
    year: 'numeric',
  }).format(today)

  const refreshData = useCallback(async () => {
    try {
      const currentData = await loadHouseholdData(teamId)
      setData(currentData)
      setDataError('')
    } catch (error) {
      setDataError(errorMessage(error))
    }
  }, [teamId])

  useEffect(() => {
    let active = true
    async function initialLoad() {
      try {
        const currentData = await loadHouseholdData(teamId)
        if (!active) return
        setData(currentData)
        setDataError('')
      } catch (error) {
        if (active) setDataError(errorMessage(error))
      }
    }

    void initialLoad()
    const unsubscribe = client.subscribe(appwriteChannels(), () => {
      void refreshData()
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [refreshData, teamId])

  const dataLoading = data === null && !dataError
  const visibleData = data ?? emptyData
  const monthTransactions = useMemo(
    () => visibleData.transactions.filter((item) => item.date.startsWith(currentMonth)),
    [currentMonth, visibleData.transactions],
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
      visibleData.commitments.filter(
        (item) =>
          item.startMonth <= currentMonth &&
          (!item.endDate || item.endDate.slice(0, 7) >= currentMonth),
      ),
    [currentMonth, visibleData.commitments],
  )
  const upcomingCommitments = useMemo(
    () =>
      visibleData.commitments.filter(
        (item) =>
          item.startMonth > currentMonth &&
          (!item.endDate || item.endDate.slice(0, 7) >= item.startMonth),
      ),
    [currentMonth, visibleData.commitments],
  )
  const listedCommitments = useMemo(
    () =>
      visibleData.commitments.filter(
        (item) => !item.endDate || item.endDate.slice(0, 7) >= currentMonth,
      ),
    [currentMonth, visibleData.commitments],
  )

  const paidCommitmentIds = new Set(
    monthTransactions
      .map((item) => item.commitmentId)
      .filter((id): id is string => Boolean(id)),
  )
  const unpaidCommitments = monthCommitments.filter(
    (item) => !paidCommitmentIds.has(item.id),
  )
  const committedAmount = unpaidCommitments.reduce(
    (sum, item) => sum + item.amountCents,
    0,
  )
  const estimatedAvailable = totals.balance - committedAmount
  const recentTransactions = [...monthTransactions]
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 5)

  async function saveTransaction(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const amountCents = parseAmount(String(form.get('amount') ?? ''))
    const description = String(form.get('description') ?? '').trim()
    if (amountCents <= 0 || !description) return

    const kind = String(form.get('kind')) as TransactionKind
    const transaction: Transaction = {
      id: editingTransaction?.id ?? '',
      kind,
      description,
      category: String(form.get('category')),
      amountCents,
      date: String(form.get('date')),
      commitmentId: editingTransaction?.commitmentId,
    }
    setSaving(true)
    setDataError('')
    try {
      if (editingTransaction) {
        await updateTransaction(teamId, transaction)
        setData((current) => ({
          ...(current ?? emptyData),
          transactions: (current?.transactions ?? []).map((item) =>
            item.id === transaction.id ? transaction : item,
          ),
        }))
      } else {
        await addTransaction(teamId, {
          kind,
          description,
          category: transaction.category,
          amountCents,
          date: transaction.date,
        })
      }
      await refreshData()
      setTransactionModal(false)
      setEditingTransaction(null)
    } catch (error) {
      setDataError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function saveCommitment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const amountCents = parseAmount(String(form.get('amount') ?? ''))
    const name = String(form.get('name') ?? '').trim()
    const dueDate = String(form.get('dueDate') ?? '')
    const endDate = String(form.get('endDate') ?? '')
    if (!name || amountCents <= 0 || !dueDate) {
      setCommitmentError('Preencha o nome, o valor mensal e o próximo vencimento.')
      return
    }
    if (endDate && endDate < dueDate) {
      setCommitmentError('A data de término precisa ser igual ou posterior ao próximo vencimento.')
      return
    }

    setSaving(true)
    setCommitmentError('')
    setDataError('')
    try {
      const commitmentData = {
        name,
        amountCents,
        dueDay: Number(dueDate.slice(8, 10)),
        startMonth: dueDate.slice(0, 7),
        endDate,
      }
      const savedCommitment: Commitment = editingCommitment
        ? { id: editingCommitment.id, ...commitmentData }
        : {
            id: '',
            ...commitmentData,
          }
      if (editingCommitment) {
        await updateCommitment(teamId, savedCommitment)
      } else {
        const savedRow = await addCommitment(teamId, commitmentData)
        savedCommitment.id = savedRow.$id
      }
      setData((current) => ({
        ...(current ?? emptyData),
        commitments: [
          ...(current?.commitments.filter((item) => item.id !== savedCommitment.id) ?? []),
          savedCommitment,
        ],
      }))
      await refreshData()
      setCommitmentModal(false)
      setEditingCommitment(null)
    } catch (error) {
      const message = errorMessage(error)
      setCommitmentError(`Não foi possível salvar o compromisso: ${message}`)
    } finally {
      setSaving(false)
    }
  }

  async function removeCommitment(commitment: Commitment) {
    const confirmed = window.confirm(
      `Excluir “${commitment.name}”? Os gastos já registrados continuarão no histórico.`,
    )
    if (!confirmed) return
    setSaving(true)
    setDataError('')
    try {
      await deleteCommitment(teamId, commitment.id)
      setData((current) => ({
        ...(current ?? emptyData),
        commitments: (current?.commitments ?? []).filter(
          (item) => item.id !== commitment.id,
        ),
      }))
      await refreshData()
    } catch (error) {
      setDataError(`Não foi possível excluir o compromisso: ${errorMessage(error)}`)
    } finally {
      setSaving(false)
    }
  }

  async function removeTransaction(transaction: Transaction) {
    const confirmed = window.confirm(
      transaction.commitmentId
        ? `Excluir o lançamento “${transaction.description}”? O compromisso voltará a aparecer como pendente.`
        : `Excluir o lançamento “${transaction.description}”? Esta ação não pode ser desfeita.`,
    )
    if (!confirmed) return
    setSaving(true)
    setDataError('')
    try {
      await deleteTransaction(teamId, transaction.id)
      setData((current) => ({
        ...(current ?? emptyData),
        transactions: (current?.transactions ?? []).filter(
          (item) => item.id !== transaction.id,
        ),
      }))
      await refreshData()
    } catch (error) {
      setDataError(`Não foi possível excluir o lançamento: ${errorMessage(error)}`)
    } finally {
      setSaving(false)
    }
  }

  async function markCommitmentPaid(commitment: Commitment) {
    if (paidCommitmentIds.has(commitment.id)) return

    setSaving(true)
    setDataError('')
    try {
      await addTransaction(teamId, {
        kind: 'expense',
        description: commitment.name,
        category: 'Dívida',
        amountCents: commitment.amountCents,
        date: localDateString(),
        commitmentId: commitment.id,
      })
      await refreshData()
    } catch (error) {
      setDataError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  async function submitInvitation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const email = String(form.get('email') ?? '').trim()
    if (!email) return
    setSaving(true)
    setInviteError('')
    try {
      await onInvite(email)
      setInviteModal(false)
    } catch (error) {
      setInviteError(errorMessage(error))
    } finally {
      setSaving(false)
    }
  }

  function showTransactionForm(kind: TransactionKind = 'expense') {
    setEditingTransaction(null)
    setTransactionKind(kind)
    setTransactionModal(true)
  }

  function showTransactionEditor(transaction: Transaction) {
    setEditingTransaction(transaction)
    setTransactionKind(transaction.kind)
    setTransactionModal(true)
  }

  function showCommitmentEditor(commitment: Commitment) {
    setEditingCommitment(commitment)
    setCommitmentError('')
    setCommitmentModal(true)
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
          <span className="avatar avatar-one">
            {userName.slice(0, 1).toUpperCase()}
          </span>
          <span className="avatar avatar-two" aria-hidden="true">
            +
          </span>
          <span className="team-name">{teamName}</span>
          <button
            className="header-link"
            onClick={() => {
              setInviteError('')
              setInviteModal(true)
            }}
          >
            Convidar
          </button>
          <button className="header-link" onClick={() => void onLogout()}>
            Sair
          </button>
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

        {dataError && (
          <div className="notice notice-error" role="alert">
            <span>{dataError}</span>
            <button className="header-link" onClick={() => void refreshData()}>
              Tentar novamente
            </button>
          </div>
        )}
        {dataLoading && (
          <div className="notice notice-info" role="status">
            Sincronizando os dados do casal…
          </div>
        )}
        <div className="notice notice-info">
          <span className="notice-icon" aria-hidden="true">
            i
          </span>
          Os lançamentos são compartilhados com os membros deste espaço do
          casal.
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
                        ? upcomingCommitments.length > 0
                          ? `${upcomingCommitments.length} compromisso${upcomingCommitments.length === 1 ? '' : 's'} ${upcomingCommitments.length === 1 ? 'começa' : 'começam'} em ${formatMonth(upcomingCommitments[0].startMonth)}`
                          : 'Nenhum compromisso pendente neste mês'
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
              {upcomingCommitments.length > 0 && (
                <div className="commitment-preview">
                  {upcomingCommitments.slice(0, 3).map((item) => (
                    <div className="commitment-row" key={item.id}>
                      <span className="commitment-dot" aria-hidden="true" />
                      <span className="commitment-name">{item.name}</span>
                      <span className="commitment-date">
                        a partir de {formatMonth(item.startMonth)}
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
                <TransactionList
                  items={recentTransactions}
                  onEdit={showTransactionEditor}
                  onRemove={(item) => void removeTransaction(item)}
                  disabled={saving}
                />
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
              <TransactionList
                items={sortedTransactions}
                onEdit={showTransactionEditor}
                onRemove={(item) => void removeTransaction(item)}
                disabled={saving}
              />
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
            {listedCommitments.length === 0 ? (
              <EmptyMessage text="Adicionem uma conta ou dívida para acompanhar o valor e quando ela termina." />
            ) : (
              <div className="commitment-list">
                {listedCommitments
                  .slice()
                  .sort(
                    (a, b) =>
                      a.startMonth.localeCompare(b.startMonth) ||
                      a.dueDay - b.dueDay,
                  )
                  .map((item) => {
                    const startsLater = item.startMonth > currentMonth
                    const paid = paidCommitmentIds.has(item.id)
                    return (
                      <article className="commitment-card" key={item.id}>
                        <div className="commitment-card-icon" aria-hidden="true">
                          {paid ? '✓' : '↻'}
                        </div>
                        <div className="commitment-card-copy">
                          <strong>{item.name}</strong>
                          <span>
                            {startsLater
                              ? `Começa em ${formatMonth(item.startMonth)} · vence dia ${item.dueDay}`
                              : `Vence dia ${item.dueDay}`}
                            {!startsLater &&
                              (item.endDate
                                ? ` · até ${formatDate(item.endDate)}`
                                : ' · recorrente')}
                          </span>
                        </div>
                        <div className="commitment-card-action">
                          <strong>{formatCurrency(item.amountCents)}</strong>
                          {startsLater ? (
                            <span className="paid-label">
                              Ainda não começa neste mês
                            </span>
                          ) : paid ? (
                            <span className="paid-label">Pago este mês</span>
                          ) : (
                            <button
                              className="mark-paid-button"
                              disabled={saving}
                              onClick={() => markCommitmentPaid(item)}
                            >
                              Marcar como pago
                            </button>
                          )}
                          <RecordActions
                            label={item.name}
                            disabled={saving}
                            onEdit={() => showCommitmentEditor(item)}
                            onRemove={() => void removeCommitment(item)}
                          />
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
        <span>Os dados são sincronizados pelo Appwrite no espaço do casal.</span>
      </footer>

      {transactionModal && (
        <Modal
          title={
            editingTransaction
              ? transactionKind === 'expense'
                ? 'Editar gasto'
                : 'Editar entrada'
              : transactionKind === 'expense'
                ? 'Novo gasto'
                : 'Nova entrada'
          }
          onClose={() => {
            setTransactionModal(false)
            setEditingTransaction(null)
          }}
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
                defaultValue={editingTransaction?.description ?? ''}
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
                  defaultValue={
                    editingTransaction
                      ? (editingTransaction.amountCents / 100).toFixed(2)
                      : ''
                  }
                  required
                />
              </label>
              <label>
                Data
                <input
                  name="date"
                  type="date"
                  defaultValue={editingTransaction?.date ?? localDateString(today)}
                  required
                />
              </label>
            </div>
            <label>
              Categoria
              <select
                name="category"
                defaultValue={
                  editingTransaction?.category ??
                  (transactionKind === 'expense' ? 'Alimentação' : 'Salário')
                }
                key={`${transactionKind}-${editingTransaction?.id ?? 'new'}`}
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
              O lançamento será salvo no espaço do casal e sincronizado entre vocês.
            </p>
            <button
              className="button button-primary form-submit"
              type="submit"
              disabled={saving}
            >
              {saving
                ? 'Salvando…'
                : editingTransaction
                  ? 'Salvar alterações'
                  : 'Salvar lançamento'}
            </button>
          </form>
        </Modal>
      )}

      {commitmentModal && (
        <Modal
          title={editingCommitment ? 'Editar compromisso fixo' : 'Novo compromisso fixo'}
          onClose={() => {
            setCommitmentError('')
            setCommitmentModal(false)
            setEditingCommitment(null)
          }}
        >
          <form className="form-stack" onSubmit={saveCommitment}>
            {commitmentError && (
              <div className="notice notice-error" role="alert">
                {commitmentError}
              </div>
            )}
            <label>
              Nome da conta ou dívida
              <input
                autoFocus
                name="name"
                defaultValue={editingCommitment?.name ?? ''}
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
                  defaultValue={
                    editingCommitment
                      ? (editingCommitment.amountCents / 100).toFixed(2)
                      : ''
                  }
                  required
                />
              </label>
              <label>
                Próximo vencimento
                <input
                  name="dueDate"
                  type="date"
                  defaultValue={
                    editingCommitment
                      ? `${editingCommitment.startMonth}-${String(editingCommitment.dueDay).padStart(2, '0')}`
                      : localDateString(today)
                  }
                  required
                />
              </label>
            </div>
            <label>
              Termina em <span className="optional-label">(opcional)</span>
              <input
                name="endDate"
                type="date"
                defaultValue={editingCommitment?.endDate ?? ''}
              />
            </label>
            <p className="form-note">
              O valor será considerado nos compromissos mensais até a data de
              término.
            </p>
            <button
              className="button button-primary form-submit"
              type="submit"
              disabled={saving}
            >
              {saving
                ? 'Salvando…'
                : editingCommitment
                  ? 'Salvar alterações'
                  : 'Salvar compromisso'}
            </button>
          </form>
        </Modal>
      )}

      {inviteModal && (
        <Modal
          title="Convidar para o espaço do casal"
          onClose={() => setInviteModal(false)}
        >
          <form className="form-stack" onSubmit={submitInvitation}>
            {inviteError && (
              <div className="notice notice-error" role="alert">
                {inviteError}
              </div>
            )}
            <label>
              E-mail da pessoa que você quer convidar
              <input
                autoFocus
                name="email"
                type="email"
                placeholder="nome@exemplo.com"
                required
              />
            </label>
            <p className="form-note">
              A pessoa receberá um convite para criar o próprio acesso e ver os
              dados compartilhados.
            </p>
            <button
              className="button button-primary form-submit"
              type="submit"
              disabled={saving}
            >
              {saving ? 'Enviando…' : 'Enviar convite'}
            </button>
          </form>
        </Modal>
      )}
    </div>
  )
}

function TransactionList({
  items,
  onEdit,
  onRemove,
  disabled,
}: {
  items: Transaction[]
  onEdit: (transaction: Transaction) => void
  onRemove: (transaction: Transaction) => void
  disabled: boolean
}) {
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
          <RecordActions
            label={item.description}
            disabled={disabled}
            onEdit={() => onEdit(item)}
            onRemove={() => onRemove(item)}
          />
        </article>
      ))}
    </div>
  )
}

function RecordActions({
  label,
  disabled,
  onEdit,
  onRemove,
}: {
  label: string
  disabled: boolean
  onEdit: () => void
  onRemove: () => void
}) {
  return (
    <div className="record-actions">
      <button
        className="record-action-button"
        type="button"
        aria-label={`Editar ${label}`}
        title={`Editar ${label}`}
        disabled={disabled}
        onClick={onEdit}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="m15 5 4 4M4 20l4-.8L19 8a2.8 2.8 0 0 0-4-4L4 15z" />
        </svg>
      </button>
      <button
        className="record-action-button record-action-delete"
        type="button"
        aria-label={`Excluir ${label}`}
        title={`Excluir ${label}`}
        disabled={disabled}
        onClick={onRemove}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5" />
        </svg>
      </button>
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
