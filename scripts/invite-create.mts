import "./env.mts";
import { randomBytes } from "node:crypto";
import { db, getPool } from "../src/lib/db";
import { invites } from "../src/lib/db/schema";

/** Mint invite codes: `npm run invite:create [-- N]` (default 1). */
const n = Math.max(1, Number.parseInt(process.argv[2] ?? "1", 10) || 1);

function inviteCode(): string {
  // 8 random base36 chars from crypto-grade bytes.
  let s = "";
  while (s.length < 8) {
    s += randomBytes(8).readBigUInt64BE().toString(36);
  }
  return `inv_${s.slice(0, 8)}`;
}

const codes = Array.from({ length: n }, inviteCode);
await db.insert(invites).values(codes.map((code) => ({ code, usesLeft: 1 })));

for (const code of codes) console.log(code);
await getPool().end();
process.exit(0);
