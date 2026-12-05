import type { Config } from "@netlify/functions";
import { desc, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { walletTransactions } from "../../db/schema.js";
import { getSession } from "../lib/session.js";
import {
  CEO_MONTHLY_SALARY,
  PAYROLL_DAY,
  WalletError,
  ensureCorporateVault,
  ensureWallet,
  executeTransfer,
  listTransactions,
  nextPayrollDate,
  parseAmount,
  payrollPeriod,
  resolveRecipient,
  runCeoPayroll,
  staffDirectory,
} from "../lib/wallets.js";

const clean = (v: unknown, max = 280) => (typeof v === "string" ? v.trim().slice(0, max) : "");

export default async (req: Request) => {
  const session = await getSession(req);
  if (!session) {
    return Response.json({ error: "Unauthorized: Active, non-frozen staff session required." }, { status: 401 });
  }
  const isCeo = session.role === "ceo";

  try {
    if (req.method === "GET") {
      const personal = await ensureWallet(session.idKey, session.name);
      const corporate = isCeo ? await ensureCorporateVault() : null;
      const walletIds = corporate ? [personal.id, corporate.id] : [personal.id];

      const [transactions, directory] = await Promise.all([listTransactions(walletIds), staffDirectory()]);

      let payroll = null;
      if (isCeo) {
        const history = await db
          .select()
          .from(walletTransactions)
          .where(eq(walletTransactions.kind, "payroll"))
          .orderBy(desc(walletTransactions.createdAt))
          .limit(12);
        const [currentPaid] = await db
          .select({ id: walletTransactions.id })
          .from(walletTransactions)
          .where(eq(walletTransactions.payrollPeriod, payrollPeriod()));
        payroll = {
          amount: CEO_MONTHLY_SALARY,
          day: PAYROLL_DAY,
          nextDate: nextPayrollDate(),
          currentPeriodPaid: !!currentPaid,
          currentPeriodDue: new Date().getUTCDate() >= PAYROLL_DAY,
          history,
        };
      }

      return Response.json({
        owner: { idKey: session.idKey, name: session.name, role: session.role },
        personal,
        corporate,
        transactions,
        directory: directory.filter((d) => d.ownerKey !== session.idKey),
        payroll,
      });
    }

    if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      const action = body.action;

      // P2P transfer from the caller's personal wallet.
      if (action === "transfer") {
        const amount = parseAmount(body.amount);
        const sender = await ensureWallet(session.idKey, session.name);
        const recipient = await resolveRecipient(clean(body.to, 40));
        const result = await executeTransfer({
          fromWalletId: sender.id,
          toWalletId: recipient.id,
          amount,
          kind: "transfer",
          memo: clean(body.memo),
          initiatedBy: session.name,
        });
        return Response.json({ ...result, recipient: { name: recipient.ownerName, walletNumber: recipient.walletNumber } });
      }

      // CEO salary / loan distribution window.
      if (action === "distribute") {
        if (!isCeo) {
          return Response.json({ error: "Permission Denied: Only CEO Mubashir Holmes can distribute salaries and loans." }, { status: 403 });
        }
        const kind = body.kind === "loan" ? "loan" : body.kind === "salary" ? "salary" : null;
        if (!kind) return Response.json({ error: "Choose salary or loan." }, { status: 400 });
        const amount = parseAmount(body.amount);
        const source = body.source === "personal"
          ? await ensureWallet(session.idKey, session.name)
          : await ensureCorporateVault();
        const recipient = await resolveRecipient(clean(body.to, 40));
        const result = await executeTransfer({
          fromWalletId: source.id,
          toWalletId: recipient.id,
          amount,
          kind,
          memo: clean(body.memo),
          initiatedBy: session.name,
        });
        return Response.json({ ...result, recipient: { name: recipient.ownerName, walletNumber: recipient.walletNumber } });
      }

      // Catch-up for a missed scheduled run; idempotent per month.
      if (action === "run_payroll") {
        if (!isCeo) {
          return Response.json({ error: "Permission Denied: CEO access required." }, { status: 403 });
        }
        return Response.json(await runCeoPayroll(new Date(), `payroll catch-up by ${session.name}`));
      }

      return Response.json({ error: "Unknown wallet action." }, { status: 400 });
    }

    return new Response("Method not allowed", { status: 405 });
  } catch (err: any) {
    if (err instanceof WalletError) {
      return Response.json({ error: err.message }, { status: err.status });
    }
    console.error("Wallet error", err);
    return Response.json({ error: "Wallet service error. No funds were moved." }, { status: 500 });
  }
};

export const config: Config = {
  path: "/api/wallet",
};
