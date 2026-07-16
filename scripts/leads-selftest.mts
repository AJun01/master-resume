/**
 * Job-leads self-test — no network, no DB. Run: npx tsx scripts/leads-selftest.mts
 * Covers the pure scoring/ordering logic and, via a mocked global fetch,
 * every source adapter's zod parsing + normalization (fixture regression:
 * upstream schema drift turns red here first).
 */
import assert from "node:assert/strict";
import { lexicalScore, comparePicks, masterKeywords } from "../src/lib/leads/score.ts";
import { batchDateKey, leadsSearchQueries } from "../src/lib/leads/config.ts";
import { fetchLever } from "../src/lib/leads/adapters/lever.ts";
import { fetchAshby } from "../src/lib/leads/adapters/ashby.ts";
import { fetchGreenhouse } from "../src/lib/leads/adapters/greenhouse.ts";
import type { Master } from "../src/lib/master/schema.ts";

let n = 0;
const ok = (l: string) => (n++, console.log(`  ✓ ${l}`));

// ---- lexical scoring ----
const kws = ["react", "postgresql", "rag pipeline", "kubernetes"];
const jd = "We need React and PostgreSQL experience; RAG pipeline work is a plus.";
const r = lexicalScore(jd, kws);
assert.equal(r.matched.length, 3);
assert.ok(Math.abs(r.score - 0.75) < 1e-9);
assert.equal(lexicalScore("", kws).score, 0);
assert.equal(lexicalScore(jd, []).score, 0);
ok("lexicalScore: fraction matched, safe on empty inputs");

// ---- pick ordering ----
const t0 = new Date("2026-07-15T00:00:00Z");
const t1 = new Date("2026-07-15T08:00:00Z");
const mk = (llm: number | null, lex: number, at: Date) => ({
  llmScore: llm,
  lexicalScore: lex,
  freshAt: at,
});
assert.ok(comparePicks(mk(90, 0, t0), mk(80, 0, t1)) < 0, "higher LLM first");
assert.ok(comparePicks(mk(85, 0, t1), mk(85, 0, t0)) < 0, "tie → fresher first");
assert.ok(comparePicks(mk(null, 0.9, t0), mk(80, 0, t0)) < 0, "lexical fallback comparable (90 vs 80)");
ok("comparePicks: llm desc, epsilon tie → recency");

// ---- master keyword universe ----
const master = {
  skills: { core: { label: "Core", items: ["React", "React", "Python"], roles: [] } },
  experience: [
    {
      bullets: [{ keywords: ["RAG", "python"] }],
    },
  ],
} as unknown as Master;
const uni = masterKeywords(master);
assert.deepEqual([...uni].sort(), ["python", "rag", "react"]);
ok("masterKeywords: skills ∪ bullet keywords, lowercased + deduped");

// ---- config helpers ----
assert.match(batchDateKey(new Date("2026-07-15T23:59:00Z")), /^2026-07-15$/);
process.env.LEADS_SEARCH_QUERIES = " ai engineer , , software engineer new grad ";
assert.deepEqual(leadsSearchQueries(), ["ai engineer", "software engineer new grad"]);
ok("batchDateKey UTC + query parsing trims/filters");

// ---- adapters via mocked fetch (fixture regression) ----
const realFetch = globalThis.fetch;
const respond = (body: unknown) =>
  Promise.resolve(
    new Response(JSON.stringify(body), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    }),
  );

// Lever fixture
globalThis.fetch = (() =>
  respond([
    {
      id: "ab1",
      text: "Software Engineer",
      createdAt: 1784073600000, // 2026-07-15T00:00:00Z
      hostedUrl: "https://jobs.lever.co/acme/ab1",
      descriptionPlain: "Build things with TypeScript.",
      categories: { location: "NYC", allLocations: ["NYC", "Remote"] },
      workplaceType: "hybrid",
    },
  ])) as typeof fetch;
{
  const [p] = await fetchLever("acme", "Acme");
  assert.equal(p.externalId, "ab1");
  assert.equal(p.jdComplete, true);
  assert.deepEqual(p.locations, ["NYC", "Remote"]);
  assert.equal(p.remote, false); // workplaceType hybrid
  assert.equal(p.postedAtClaim?.toISOString().slice(0, 10), "2026-07-15");
}
ok("lever adapter: parse + normalize");

// Ashby fixture
globalThis.fetch = (() =>
  respond({
    jobs: [
      {
        id: "j9",
        title: "AI Engineer",
        location: "San Francisco",
        secondaryLocations: [{ location: "Remote US" }],
        publishedAt: "2026-07-15T01:00:00Z",
        isRemote: true,
        jobUrl: "https://jobs.ashbyhq.com/acme/j9",
        descriptionHtml: "<p>LLM &amp; RAG work</p>",
      },
    ],
  })) as typeof fetch;
{
  const [p] = await fetchAshby("acme", "Acme");
  assert.equal(p.remote, true);
  assert.deepEqual(p.locations, ["San Francisco", "Remote US"]);
  assert.ok(p.jdText?.includes("LLM & RAG work"));
  assert.equal(p.jdComplete, true);
}
ok("ashby adapter: parse + html→text");

// Greenhouse fixture (list + detail, detail only when needDetails=true)
let detailHits = 0;
globalThis.fetch = ((url: RequestInfo | URL) => {
  const u = String(url);
  if (/\/jobs\/\d+$/.test(u)) {
    detailHits++;
    return respond({ id: 77, content: "&lt;p&gt;Great job&lt;/p&gt;" });
  }
  return respond({
    jobs: [
      {
        id: 77,
        title: "Backend Engineer",
        updated_at: "2026-07-15T02:00:00Z",
        absolute_url: "https://boards.greenhouse.io/acme/jobs/77",
        location: { name: "Remote - US" },
      },
      {
        id: 78,
        title: "Old Role",
        updated_at: "2026-07-01T00:00:00Z",
        absolute_url: "https://boards.greenhouse.io/acme/jobs/78",
        location: { name: "NYC" },
      },
    ],
  });
}) as typeof fetch;
{
  const posts = await fetchGreenhouse("acme", "Acme", (id) => id === "77");
  assert.equal(posts.length, 2);
  assert.equal(detailHits, 1, "detail fetched ONLY for needDetails ids");
  const fresh = posts.find((p) => p.externalId === "77")!;
  assert.equal(fresh.jdText, "Great job");
  assert.equal(fresh.jdComplete, true);
  assert.equal(fresh.remote, true); // "Remote - US"
  const old = posts.find((p) => p.externalId === "78")!;
  assert.equal(old.jdComplete, false);
}
ok("greenhouse adapter: list/detail split, unescape, selective detail fetch");

globalThis.fetch = realFetch;

console.log(`\nleads self-test: ${n} groups passed ✓`);
