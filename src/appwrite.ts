import {
  Account,
  AppwriteException,
  Client,
  ID,
  Permission,
  Query,
  Role,
  TablesDB,
  Teams,
  type Models,
} from 'appwrite'
import type { AppData, Commitment, Transaction } from './types'

const config = {
  endpoint: import.meta.env.VITE_APPWRITE_ENDPOINT as string | undefined,
  projectId: import.meta.env.VITE_APPWRITE_PROJECT_ID as string | undefined,
  databaseId: import.meta.env.VITE_APPWRITE_DATABASE_ID as string | undefined,
  transactionsTableId: import.meta.env
    .VITE_APPWRITE_TRANSACTIONS_TABLE_ID as string | undefined,
  commitmentsTableId: import.meta.env
    .VITE_APPWRITE_COMMITMENTS_TABLE_ID as string | undefined,
}

export const appwriteConfigured = Object.values(config).every(Boolean)

export const client = new Client()
if (config.endpoint && config.projectId) {
  client.setEndpoint(config.endpoint).setProject(config.projectId)
}

export const account = new Account(client)
export const tablesDB = new TablesDB(client)
export const teams = new Teams(client)

type TransactionRow = Models.Row & {
  householdId: string
  kind: string
  description: string
  category: string
  amountCents: number
  date: string
  commitmentId?: string
}

type CommitmentRow = Models.Row & {
  householdId: string
  name: string
  amountCents: number
  dueDay: number
  startMonth: string
  endDate?: string | null
}

function requireDatabaseConfig() {
  if (
    !config.databaseId ||
    !config.transactionsTableId ||
    !config.commitmentsTableId
  ) {
    throw new Error('A configuração do banco Appwrite está incompleta.')
  }
}

function householdPermissions(teamId: string, allowDelete = true) {
  const team = Role.team(teamId)
  const permissions = [
    Permission.read(team),
    Permission.update(team),
  ]
  if (allowDelete) permissions.push(Permission.delete(team))
  return permissions
}

async function deleteHouseholdRow(tableId: string, rowId: string, teamId: string) {
  requireDatabaseConfig()
  const params = {
    databaseId: config.databaseId!,
    tableId,
    rowId,
  }

  // Older rows were created with read/update permissions only. Upgrade that
  // row's permission for this household before deleting it; never grant
  // table-wide or public delete access.
  await tablesDB.updateRow({
    ...params,
    data: {},
    permissions: householdPermissions(teamId),
  })
  return tablesDB.deleteRow(params)
}

async function listAllRows<Row extends Models.Row>(
  tableId: string,
  teamId: string,
) {
  const rows: Row[] = []
  const pageSize = 100
  let offset = 0

  while (true) {
    const page = await tablesDB.listRows<Row>({
      databaseId: config.databaseId!,
      tableId,
      queries: [
        Query.equal('householdId', teamId),
        Query.limit(pageSize),
        Query.offset(offset),
      ],
      ttl: 0,
    })
    rows.push(...page.rows)
    if (page.rows.length < pageSize) return rows
    offset += pageSize
  }
}

function mapTransaction(row: TransactionRow): Transaction {
  if (row.kind !== 'income' && row.kind !== 'expense') {
    throw new Error(`Lançamento inválido no banco: ${row.$id}`)
  }
  if (
    typeof row.description !== 'string' ||
    typeof row.category !== 'string' ||
    typeof row.amountCents !== 'number' ||
    typeof row.date !== 'string'
  ) {
    throw new Error(`Lançamento incompleto no banco: ${row.$id}`)
  }
  return {
    id: row.$id,
    kind: row.kind,
    description: row.description,
    category: row.category,
    amountCents: row.amountCents,
    date: row.date,
    commitmentId: row.commitmentId || undefined,
  }
}

function mapCommitment(row: CommitmentRow): Commitment {
  if (
    typeof row.name !== 'string' ||
    typeof row.amountCents !== 'number' ||
    typeof row.dueDay !== 'number' ||
    typeof row.startMonth !== 'string' ||
    (row.endDate != null && typeof row.endDate !== 'string')
  ) {
    throw new Error(`Compromisso incompleto no banco: ${row.$id}`)
  }
  return {
    id: row.$id,
    name: row.name,
    amountCents: row.amountCents,
    dueDay: row.dueDay,
    startMonth: row.startMonth,
    endDate: row.endDate ?? '',
  }
}

export async function loadHouseholdData(teamId: string): Promise<AppData> {
  requireDatabaseConfig()
  const [transactions, commitments] = await Promise.all([
    listAllRows<TransactionRow>(
      config.transactionsTableId!,
      teamId,
    ),
    listAllRows<CommitmentRow>(
      config.commitmentsTableId!,
      teamId,
    ),
  ])
  return {
    transactions: transactions.map(mapTransaction),
    commitments: commitments.map(mapCommitment),
  }
}

export async function addTransaction(
  teamId: string,
  transaction: Omit<Transaction, 'id'>,
) {
  requireDatabaseConfig()
  if (
    transaction.description.length > 70 ||
    transaction.category.length > 30 ||
    transaction.date.length !== 10 ||
    (transaction.commitmentId && transaction.commitmentId.length > 36)
  ) {
    throw new Error('Confira os limites dos campos do lançamento.')
  }
  return tablesDB.createRow({
    databaseId: config.databaseId!,
    tableId: config.transactionsTableId!,
    rowId: ID.unique(),
    data: { ...transaction, householdId: teamId },
    permissions: householdPermissions(teamId),
  })
}

export async function addCommitment(
  teamId: string,
  commitment: Omit<Commitment, 'id'>,
) {
  requireDatabaseConfig()
  if (
    commitment.name.length > 70 ||
    commitment.startMonth.length !== 7 ||
    (commitment.endDate && commitment.endDate.length !== 10) ||
    commitment.dueDay < 1 ||
    commitment.dueDay > 31
  ) {
    throw new Error('Confira os limites dos campos do compromisso.')
  }
  const { endDate, ...commitmentData } = commitment
  return tablesDB.createRow({
    databaseId: config.databaseId!,
    tableId: config.commitmentsTableId!,
    rowId: ID.unique(),
    data: { ...commitmentData, ...(endDate ? { endDate } : {}), householdId: teamId },
    permissions: householdPermissions(teamId),
  })
}

export async function updateTransaction(
  teamId: string,
  transaction: Transaction,
) {
  requireDatabaseConfig()
  const { id, ...data } = transaction
  return tablesDB.updateRow({
    databaseId: config.databaseId!,
    tableId: config.transactionsTableId!,
    rowId: id,
    data,
    permissions: householdPermissions(teamId),
  })
}

export async function deleteTransaction(teamId: string, transactionId: string) {
  return deleteHouseholdRow(config.transactionsTableId!, transactionId, teamId)
}

export async function updateCommitment(
  teamId: string,
  commitment: Commitment,
) {
  requireDatabaseConfig()
  const { id, ...data } = commitment
  const { endDate, ...commitmentData } = data
  return tablesDB.updateRow({
    databaseId: config.databaseId!,
    tableId: config.commitmentsTableId!,
    rowId: id,
    data: {
      ...commitmentData,
      ...(endDate ? { endDate } : { endDate: null }),
    },
    permissions: householdPermissions(teamId),
  })
}

export async function deleteCommitment(teamId: string, commitmentId: string) {
  return deleteHouseholdRow(config.commitmentsTableId!, commitmentId, teamId)
}

export function appwriteChannels() {
  requireDatabaseConfig()
  return [
    `tablesdb.${config.databaseId}.tables.${config.transactionsTableId}.rows`,
    `tablesdb.${config.databaseId}.tables.${config.commitmentsTableId}.rows`,
  ]
}

export { AppwriteException }
