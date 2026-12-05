import type { Config } from "@netlify/functions";
import { runCeoPayroll } from "../lib/wallets.js";

// Deposits 10 Million BKT from the corporate vault into the CEO's personal wallet on the 6th.
export default async () => {
  const result = await runCeoPayroll();
  console.log(`CEO payroll ${result.period}: ${result.status}`);
};

export const config: Config = {
  schedule: "15 0 6 * *", // 00:15 UTC on the 6th of every month
};
