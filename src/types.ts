export type TransactionKind = 'income' | 'expense'

export type Transaction = {
  id: string
  kind: TransactionKind
  description: string
  category: string
  amountCents: number
  date: string
  commitmentId?: string
}

export type Commitment = {
  id: string
  name: string
  amountCents: number
  dueDay: number
  startMonth: string
  endDate: string
}

export type AppData = {
  transactions: Transaction[]
  commitments: Commitment[]
}

export const emptyData: AppData = { transactions: [], commitments: [] }
