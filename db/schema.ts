import { pgTable, serial, text, timestamp, integer, boolean, bigint, uniqueIndex, index, check } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const mediaItems = pgTable("media_items", {
  id: serial().primaryKey(),
  type: text().notNull(),
  title: text().notNull(),
  genre: text().notNull(),
  creator: text().notNull(),
  description: text().notNull().default("No description provided."),
  thumbnail: text().notNull().default(""),
  createdAt: timestamp("created_at").defaultNow(),
});

export const episodes = pgTable("episodes", {
  id: serial().primaryKey(),
  mediaItemId: integer("media_item_id").notNull().references(() => mediaItems.id),
  season: integer().notNull().default(1),
  episode: integer().notNull().default(1),
  name: text().notNull().default(""),
  url: text().notNull(),
});

// PR Team candidate submissions awaiting CEO Cabin review
export const nominations = pgTable("nominations", {
  id: serial().primaryKey(),
  candidateName: text("candidate_name").notNull(),
  proposedRole: text("proposed_role").notNull(),
  email: text().notNull().default(""),
  phone: text().notNull().default(""),
  details: text().notNull().default(""),
  submittedBy: text("submitted_by").notNull(),
  status: text().notNull().default("pending"), // pending | approved | rejected
  reviewedBy: text("reviewed_by"),
  reviewNote: text("review_note").notNull().default(""),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => [index("nominations_status_idx").on(t.status)]);

// Staff account IDs. Each rotation deactivates the old row and issues a new one for the same member_key.
export const teamAccounts = pgTable("team_accounts", {
  id: serial().primaryKey(),
  accountNumber: text("account_number").notNull().unique(),
  memberKey: text("member_key").notNull(),
  memberName: text("member_name").notNull(),
  title: text().notNull().default(""),
  role: text().notNull().default("employee"),
  nominationId: integer("nomination_id").references(() => nominations.id),
  status: text().notNull().default("active"), // active | deactivated
  isPermanent: boolean("is_permanent").notNull().default(false),
  issuedBy: text("issued_by").notNull().default(""),
  createdAt: timestamp("created_at").defaultNow(),
  deactivatedAt: timestamp("deactivated_at"),
}, (t) => [
  uniqueIndex("team_accounts_one_active_per_member").on(t.memberKey).where(sql`status = 'active'`),
]);

// BKT wallets. Every member has one personal vault; the CEO additionally holds the corporate vault.
// Wallet numbers are permanent (unlike rotating sign-in IDs) so money can always be sent to them.
export const wallets = pgTable("wallets", {
  id: serial().primaryKey(),
  walletNumber: text("wallet_number").notNull().unique(),
  ownerKey: text("owner_key").notNull(),
  ownerName: text("owner_name").notNull(),
  vaultType: text("vault_type").notNull().default("personal"), // personal | corporate
  balance: bigint({ mode: "number" }).notNull().default(0),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => [
  uniqueIndex("wallets_owner_vault_unique").on(t.ownerKey, t.vaultType),
  check("wallets_balance_non_negative", sql`${t.balance} >= 0`),
]);

// Immutable ledger of every BKT movement. fromWalletId is null for minted funds (vault genesis).
export const walletTransactions = pgTable("wallet_transactions", {
  id: serial().primaryKey(),
  fromWalletId: integer("from_wallet_id").references(() => wallets.id),
  toWalletId: integer("to_wallet_id").notNull().references(() => wallets.id),
  amount: bigint({ mode: "number" }).notNull(),
  kind: text().notNull(), // genesis | transfer | payroll | salary | loan
  memo: text().notNull().default(""),
  initiatedBy: text("initiated_by").notNull(),
  // Set for automated payroll deposits so each pay period can only be paid once.
  payrollPeriod: text("payroll_period").unique(),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => [
  index("wallet_tx_from_idx").on(t.fromWalletId),
  index("wallet_tx_to_idx").on(t.toWalletId),
  check("wallet_tx_amount_positive", sql`${t.amount} > 0`),
]);

// Public star ratings and comments on catalog items.
export const reviews = pgTable("reviews", {
  id: serial().primaryKey(),
  mediaItemId: integer("media_item_id").notNull().references(() => mediaItems.id, { onDelete: "cascade" }),
  authorName: text("author_name").notNull(),
  rating: integer().notNull(),
  comment: text().notNull().default(""),
  createdAt: timestamp("created_at").defaultNow(),
}, (t) => [
  index("reviews_media_item_idx").on(t.mediaItemId),
  check("reviews_rating_range", sql`${t.rating} BETWEEN 1 AND 5`),
]);
