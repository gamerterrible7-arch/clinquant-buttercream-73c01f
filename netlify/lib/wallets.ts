import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "../../db/index.js";
import { teamAccounts, walletTransactions, wallets } from "../../db/schema.js";

export const CEO_KEY = "mubashir_holmes";
export const CEO_NAME = "CEO Mubashir Holmes";
export const CORPORATE_VAULT_GENESIS = 1_000_000_000; // 1 Billion BKT
export const CEO_MONTHLY_SALARY = 10_000_000; // 10 Million BKT
export const PAYROLL_DAY = 6;
export const MAX_TRANSFER = 1_000_000_000_000;

// Staff known to the platform before the account-ID flow existed (mirrors auth.mts).
export const CORE_STAFF = [
  { key: "mubashir_holmes", name: "CEO Mubashir Holmes", role: "ceo" },
  { key: "hassan_nolan", name: "Hassan Nolan", role: "co_exec" },
  { key: "abdullah_cruise", name: "Abdullah Cruise", role: "employee" },
  { key: "muzamil_shelby", name: "Muzamil Shelby", role: "employee" },
  { key: "saba_ahmad", name: "Saba Ahmad", role: "employee" },
];

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export class WalletError extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

// Wallet numbers look like BKT-7KQ2-M9XA-T4PE and never change, unlike rotating sign-in IDs.
function generateWalletNumber(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(12));
  const chars = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
  return `BKT-${chars.slice(0, 4)}-${chars.slice(4, 8)}-${chars.slice(8, 12)}`;
}

type Wallet = typeof wallets.$inferSelect;

async function findWallet(ownerKey: string, vaultType: string, tx: any = db): Promise<Wallet | undefined> {
  const [row] = await tx
    .select()
    .from(wallets)
    .where(and(eq(wallets.ownerKey, ownerKey), eq(wallets.vaultType, vaultType)));
  return row;
}

// Returns the member's wallet, creating an empty one on first use.
export async function ensureWallet(ownerKey: string, ownerName: string, vaultType = "personal", tx: any = db): Promise<Wallet> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await findWallet(ownerKey, vaultType, tx);
    if (existing) return existing;
    await tx
      .insert(wallets)
      .values({ walletNumber: generateWalletNumber(), ownerKey, ownerName, vaultType, balance: 0 })
      .onConflictDoNothing();
  }
  throw new WalletError("Could not open a wallet. Please retry.", 500);
}

// The corporate vault is opened once, funded with the 1 Billion BKT genesis allocation.
export async function ensureCorporateVault(): Promise<Wallet> {
  const existing = await findWallet(CEO_KEY, "corporate");
  if (existing) return existing;

  await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(wallets)
      .values({
        walletNumber: generateWalletNumber(),
        ownerKey: CEO_KEY,
        ownerName: "NiggaFlex Global Corporate Vault",
        vaultType: "corporate",
        balance: CORPORATE_VAULT_GENESIS,
      })
      .onConflictDoNothing()
      .returning();
    if (created) {
      await tx.insert(walletTransactions).values({
        fromWalletId: null,
        toWalletId: created.id,
        amount: CORPORATE_VAULT_GENESIS,
        kind: "genesis",
        memo: "Corporate vault genesis allocation",
        initiatedBy: "system",
      });
    }
  });

  const vault = await findWallet(CEO_KEY, "corporate");
  if (!vault) throw new WalletError("Corporate vault could not be opened. Please retry.", 500);
  return vault;
}

// Accepts either a permanent BKT wallet number or a member's current NFG sign-in account ID.
export async function resolveRecipient(identifier: string): Promise<Wallet> {
  const value = identifier.trim().toUpperCase();
  if (!value) throw new WalletError("Enter the recipient's wallet number or account ID.");

  const [wallet] = await db.select().from(wallets).where(eq(wallets.walletNumber, value));
  if (wallet) return wallet;

  const [account] = await db
    .select()
    .from(teamAccounts)
    .where(and(eq(teamAccounts.accountNumber, value), eq(teamAccounts.status, "active")));
  if (account) return ensureWallet(account.memberKey, account.memberName);

  throw new WalletError("No active NiggaFlex wallet or account matches that number.", 404);
}

export function parseAmount(raw: unknown): number {
  const amount = typeof raw === "string" ? Number(raw.replace(/[,\s_]/g, "")) : Number(raw);
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new WalletError("Amount must be a whole number of BKT greater than zero.");
  }
  if (amount > MAX_TRANSFER) throw new WalletError("Amount exceeds the per-transfer limit.");
  return amount;
}

type TransferInput = {
  fromWalletId: number;
  toWalletId: number;
  amount: number;
  kind: string;
  memo?: string;
  initiatedBy: string;
  payrollPeriod?: string;
};

// Moves funds atomically. The debit only succeeds if the balance covers it, so concurrent
// transfers can never overdraw a wallet; both legs and the ledger row commit together.
export async function executeTransfer(input: TransferInput) {
  if (input.fromWalletId === input.toWalletId) {
    throw new WalletError("Sender and recipient wallets must be different.");
  }

  return db.transaction(async (tx) => {
    const debit = () =>
      tx
        .update(wallets)
        .set({ balance: sql`${wallets.balance} - ${input.amount}` })
        .where(and(eq(wallets.id, input.fromWalletId), sql`${wallets.balance} >= ${input.amount}`))
        .returning({ id: wallets.id, balance: wallets.balance });
    const credit = () =>
      tx
        .update(wallets)
        .set({ balance: sql`${wallets.balance} + ${input.amount}` })
        .where(eq(wallets.id, input.toWalletId))
        .returning({ id: wallets.id });

    // Lock rows in id order so opposing transfers can't deadlock.
    let debited, credited;
    if (input.fromWalletId < input.toWalletId) {
      [debited] = await debit();
      if (!debited) throw new WalletError("Insufficient BKT balance for this transfer.", 409);
      [credited] = await credit();
    } else {
      [credited] = await credit();
      [debited] = await debit();
      if (!debited) throw new WalletError("Insufficient BKT balance for this transfer.", 409);
    }
    if (!credited) throw new WalletError("Recipient wallet no longer exists.", 404);

    const [entry] = await tx
      .insert(walletTransactions)
      .values({
        fromWalletId: input.fromWalletId,
        toWalletId: input.toWalletId,
        amount: input.amount,
        kind: input.kind,
        memo: (input.memo || "").slice(0, 280),
        initiatedBy: input.initiatedBy,
        payrollPeriod: input.payrollPeriod ?? null,
      })
      .returning();
    return { transaction: entry, senderBalance: debited.balance };
  });
}

export function payrollPeriod(date = new Date()) {
  return `ceo-salary-${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}`;
}

// Deposits the CEO's monthly salary from the corporate vault. Safe to call repeatedly:
// the unique payroll period on the ledger guarantees at most one payment per month.
export async function runCeoPayroll(now = new Date(), initiatedBy = "automated payroll") {
  const period = payrollPeriod(now);
  if (now.getUTCDate() < PAYROLL_DAY) {
    return { status: "not_due" as const, period };
  }

  const [paid] = await db
    .select({ id: walletTransactions.id })
    .from(walletTransactions)
    .where(eq(walletTransactions.payrollPeriod, period));
  if (paid) return { status: "already_paid" as const, period };

  const vault = await ensureCorporateVault();
  const personal = await ensureWallet(CEO_KEY, CEO_NAME);
  try {
    await executeTransfer({
      fromWalletId: vault.id,
      toWalletId: personal.id,
      amount: CEO_MONTHLY_SALARY,
      kind: "payroll",
      memo: `Automated CEO salary for ${period.slice("ceo-salary-".length)}`,
      initiatedBy,
      payrollPeriod: period,
    });
    return { status: "paid" as const, period };
  } catch (err: any) {
    // A concurrent run won the unique period constraint.
    if (err?.code === "23505" || err?.cause?.code === "23505") {
      return { status: "already_paid" as const, period };
    }
    throw err;
  }
}

export function nextPayrollDate(now = new Date()) {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), PAYROLL_DAY));
  if (now.getUTCDate() >= PAYROLL_DAY) next.setUTCMonth(next.getUTCMonth() + 1);
  return next;
}

// Recent ledger entries touching the given wallets, with counterparty details resolved.
export async function listTransactions(walletIds: number[], limit = 50) {
  if (!walletIds.length) return [];
  const rows = await db
    .select()
    .from(walletTransactions)
    .where(or(inArray(walletTransactions.fromWalletId, walletIds), inArray(walletTransactions.toWalletId, walletIds)))
    .orderBy(desc(walletTransactions.createdAt), desc(walletTransactions.id))
    .limit(limit);

  const ids = [...new Set(rows.flatMap((r) => [r.fromWalletId, r.toWalletId]).filter((v): v is number => v != null))];
  const parties = ids.length
    ? await db
        .select({ id: wallets.id, walletNumber: wallets.walletNumber, ownerName: wallets.ownerName, vaultType: wallets.vaultType })
        .from(wallets)
        .where(inArray(wallets.id, ids))
    : [];
  const byId = new Map(parties.map((p) => [p.id, p]));

  return rows.map((r) => ({
    ...r,
    from: r.fromWalletId != null ? byId.get(r.fromWalletId) ?? null : null,
    to: byId.get(r.toWalletId) ?? null,
  }));
}

// Personal wallets for every current staff member, so they can be paid or sent BKT.
export async function staffDirectory() {
  const active = await db
    .select({ key: teamAccounts.memberKey, name: teamAccounts.memberName, role: teamAccounts.role, title: teamAccounts.title })
    .from(teamAccounts)
    .where(eq(teamAccounts.status, "active"));

  const members = new Map<string, { key: string; name: string; role: string; title: string }>();
  for (const m of CORE_STAFF) members.set(m.key, { ...m, title: "" });
  for (const m of active) members.set(m.key, { ...m, title: m.title || members.get(m.key)?.title || "" });

  const list = [];
  for (const m of members.values()) {
    const w = await ensureWallet(m.key, m.name);
    list.push({ ownerKey: m.key, name: m.name, role: m.role, title: m.title, walletNumber: w.walletNumber });
  }
  return list;
}
