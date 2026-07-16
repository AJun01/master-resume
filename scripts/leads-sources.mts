/**
 * Manage the job-leads company registry (lead_sources).
 *
 *   npx tsx scripts/leads-sources.mts add <greenhouse|lever|ashby> <token> "<Company Name>"
 *   npx tsx scripts/leads-sources.mts list
 *   npx tsx scripts/leads-sources.mts disable <id>
 *   npx tsx scripts/leads-sources.mts enable <id>
 *
 * `add` VERIFIES the token by hitting the public board API first — a typo'd
 * token fails loudly here instead of silently failing every future batch.
 * Token discovery: check the company careers page URL —
 *   boards.greenhouse.io/<token> | jobs.lever.co/<token> | jobs.ashbyhq.com/<token>
 */
import "./env.mts";
import { eq } from "drizzle-orm";
import { db } from "../src/lib/db/index.ts";
import { leadSources } from "../src/lib/db/schema.ts";
import { newId } from "../src/lib/util/id.ts";
import { fetchGreenhouse } from "../src/lib/leads/adapters/greenhouse.ts";
import { fetchLever } from "../src/lib/leads/adapters/lever.ts";
import { fetchAshby } from "../src/lib/leads/adapters/ashby.ts";

const [cmd, ...args] = process.argv.slice(2);

async function verify(ats: string, token: string, company: string): Promise<number> {
  if (ats === "greenhouse") {
    return (await fetchGreenhouse(token, company, () => false)).length;
  }
  if (ats === "lever") return (await fetchLever(token, company)).length;
  if (ats === "ashby") return (await fetchAshby(token, company)).length;
  throw new Error(`unknown ats type: ${ats} (greenhouse|lever|ashby)`);
}

if (cmd === "add") {
  const [ats, token, company] = args;
  if (!ats || !token || !company) {
    console.error('usage: add <greenhouse|lever|ashby> <token> "<Company Name>"');
    process.exit(1);
  }
  process.stdout.write(`verifying ${ats}:${token} … `);
  const count = await verify(ats, token, company);
  console.log(`ok (${count} open postings)`);
  if (count === 0) {
    console.warn(
      `⚠ 0 open postings usually means a STALE token (some ATSes return an\n` +
        `  empty board for unknown tokens instead of 404). Check the company's\n` +
        `  careers page for where it redirects (ashbyhq/greenhouse/lever) —\n` +
        `  e.g. Plaid moved Lever→Ashby. Adding anyway; disable it if stale.`,
    );
  }
  const id = newId("lsrc");
  await db
    .insert(leadSources)
    .values({ id, company, atsType: ats, token })
    .onConflictDoNothing({ target: [leadSources.atsType, leadSources.token] });
  console.log(`added ${company} [${id}]`);
} else if (cmd === "list") {
  const rows = await db.select().from(leadSources);
  for (const r of rows) {
    console.log(
      `${r.enabled ? "✓" : "✗"} ${r.id}  ${r.atsType.padEnd(10)} ${r.token.padEnd(20)} ${r.company}` +
        (r.consecutiveFailures > 0 ? `  ⚠ ${r.consecutiveFailures} failures` : ""),
    );
  }
  if (!rows.length) console.log("(empty — add companies with the `add` command)");
} else if (cmd === "disable" || cmd === "enable") {
  const [id] = args;
  await db
    .update(leadSources)
    .set({ enabled: cmd === "enable" })
    .where(eq(leadSources.id, id));
  console.log(`${cmd}d ${id}`);
} else {
  console.error("usage: leads-sources.mts <add|list|disable|enable> …");
  process.exit(1);
}
process.exit(0);
