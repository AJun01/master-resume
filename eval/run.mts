/**
 * QA / objective eval harness (W1).
 *
 * Replays saved tailor runs through the REAL pipeline gates with no LLM call:
 *   pinned master snapshot
 *     → tailorResultSchema.parse(tailor_result.json)
 *     → [optional adversarial mutations]
 *     → resolveTailor → renderResumeHtml → runQaGate
 *   (+ optional rubric critic with --critic, which needs ANTHROPIC_API_KEY)
 *
 * The deterministic gates (ATS coverage, fact-check, change budget, format,
 * visual) are asserted exactly. The LLM critic is noisy, so it's asserted
 * against a floor (expected.minCriticTotal), never an exact match.
 *
 * Usage:
 *   tsx eval/run.mts            # assert all cases (deterministic only)
 *   tsx eval/run.mts --record   # print actuals, don't fail (seed expecteds)
 *   tsx eval/run.mts --critic   # also run the rubric critic (costs tokens)
 *
 * Run from the repo root (renderResumeHtml reads ./resume.html + ./style.css).
 */
import { promises as fs } from "node:fs";
import path from "node:path";
import { masterSchema, type Master } from "../src/lib/master/schema";
import { bulletIndex } from "../src/lib/master/validate";
import { tailorResultSchema, type TailorResult } from "../src/lib/claude/tailor";
import { jdAnalysisSchema } from "../src/lib/ats/jd-analyzer";
import { resolveTailor } from "../src/lib/resume/resolve";
import { renderResumeHtml, renderResumeText } from "../src/lib/resume/render";
import { runQaGate } from "../src/lib/ats/validate";
import { scoreWithCritic } from "../src/lib/ats/hiring-critic";
import type { QaReport } from "../src/lib/qa/types";

const ROOT = process.cwd();
const CASES_DIR = path.join(ROOT, "eval", "cases");
const RESULTS_DIR = path.join(ROOT, "eval", "results");

const RECORD = process.argv.includes("--record");
const WITH_CRITIC = process.argv.includes("--critic");

interface Mutation {
  op: "dropMetric" | "fabricateNumber" | "overTune";
  sourceId?: string;
  number?: string;
}

interface EvalCase {
  name: string;
  masterRef: string;
  tailorResult: string;
  jdAnalysis: string;
  mutations?: Mutation[];
  expected?: {
    qaPassed?: boolean;
    maxBlockers?: number;
    minAtsScore?: number;
    mustFindChecks?: string[];
    mustNotFindChecks?: string[];
    minCriticTotal?: number;
  };
  notes?: string;
}

async function readJson(rel: string): Promise<unknown> {
  return JSON.parse(await fs.readFile(path.join(ROOT, rel), "utf8"));
}

/** Locate a tailored bullet by source_id across experience + projects. */
function findBullet(tailor: TailorResult, sourceId: string) {
  for (const exp of tailor.experience) {
    const b = exp.bullets.find((x) => x.source_id === sourceId);
    if (b) return b;
  }
  for (const proj of tailor.projects) {
    const b = proj.bullets.find((x) => x.source_id === sourceId);
    if (b) return b;
  }
  return undefined;
}

/** Apply adversarial mutations so a case provably trips a deterministic gate. */
function applyMutations(
  tailor: TailorResult,
  master: Master,
  mutations: Mutation[],
): void {
  const idx = bulletIndex(master);
  for (const m of mutations) {
    if (m.op === "overTune") {
      // Flip keep/reorder bullets to a GENUINE reword. The text must differ
      // from master, or resolveBulletText downgrades it back to "keep" (and the
      // budget never moves). Append a harmless suffix: metrics stay intact and
      // no new number is introduced, so only the budget gate trips.
      const idxAll = bulletIndex(master);
      const overTune = (b: { source_id: string; action: string; text: string; change_reason: string }) => {
        if (b.action !== "keep" && b.action !== "reorder") return;
        const mb = idxAll.get(b.source_id);
        if (!mb) return;
        b.action = "reword";
        b.change_reason = "adversarial: forced over-tune";
        b.text = `${mb.text} (refined)`;
      };
      for (const exp of tailor.experience) for (const b of exp.bullets) overTune(b);
      for (const proj of tailor.projects) for (const b of proj.bullets) overTune(b);
      continue;
    }

    const sourceId = m.sourceId!;
    const b = findBullet(tailor, sourceId);
    const mb = idx.get(sourceId);
    if (!b || !mb)
      throw new Error(`mutation ${m.op}: bullet ${sourceId} not found`);

    if (m.op === "dropMetric") {
      const metric = mb.metrics[0];
      if (!metric)
        throw new Error(`dropMetric: ${sourceId} has no master metric`);
      b.action = "reword";
      b.change_reason = "adversarial: dropped metric";
      b.text = mb.text.replace(metric, "").replace(/\s{2,}/g, " ").trim();
    } else if (m.op === "fabricateNumber") {
      const fake = m.number ?? "250%";
      b.action = "reword";
      b.change_reason = "adversarial: fabricated number";
      b.text = `${mb.text} (boosted ${fake})`;
    }
  }
}

async function loadMasterSnapshot(rel: string): Promise<Master> {
  const parsed = masterSchema.safeParse(await readJson(rel));
  if (!parsed.success)
    throw new Error(`master snapshot ${rel} invalid: ${parsed.error.message}`);
  return parsed.data;
}

interface CaseOutcome {
  name: string;
  qa: QaReport;
  criticTotal: number | null;
  failures: string[];
}

async function runCase(c: EvalCase): Promise<CaseOutcome> {
  const master = await loadMasterSnapshot(c.masterRef);
  const tailor = tailorResultSchema.parse(await readJson(c.tailorResult));
  const analysis = jdAnalysisSchema.parse(await readJson(c.jdAnalysis));
  if (c.mutations?.length) applyMutations(tailor, master, c.mutations);

  const resume = resolveTailor(master, tailor);
  const html = await renderResumeHtml(resume);
  const qa = runQaGate({ master, resume, html, analysis });

  let criticTotal: number | null = null;
  if (WITH_CRITIC) {
    const text = renderResumeText(resume);
    const { score } = await scoreWithCritic({ resumeText: text });
    criticTotal = score.total;
  }

  const failures: string[] = [];
  const e = c.expected ?? {};
  const checks = [...qa.blockers, ...qa.warnings, ...qa.info].map((f) => f.check);

  if (!RECORD && e.qaPassed !== undefined && qa.passed !== e.qaPassed)
    failures.push(`qaPassed=${qa.passed}, expected ${e.qaPassed}`);
  if (e.maxBlockers !== undefined && qa.blockers.length > e.maxBlockers)
    failures.push(`blockers=${qa.blockers.length} > ${e.maxBlockers}`);
  if (e.minAtsScore !== undefined && qa.atsScore < e.minAtsScore)
    failures.push(`atsScore=${qa.atsScore} < ${e.minAtsScore}`);
  for (const must of e.mustFindChecks ?? [])
    if (!checks.includes(must)) failures.push(`missing check "${must}"`);
  for (const banned of e.mustNotFindChecks ?? [])
    if (checks.includes(banned)) failures.push(`unexpected check "${banned}"`);
  if (
    criticTotal !== null &&
    e.minCriticTotal !== undefined &&
    criticTotal < e.minCriticTotal
  )
    failures.push(`criticTotal=${criticTotal} < ${e.minCriticTotal}`);

  return { name: c.name, qa, criticTotal, failures };
}

async function main() {
  const files = (await fs.readdir(CASES_DIR))
    .filter((f) => f.endsWith(".json"))
    .sort();
  if (!files.length) {
    console.error(`No cases in ${CASES_DIR}`);
    process.exit(1);
  }

  const rows: string[] = [
    "case,qaPassed,blockers,warnings,atsScore,mustHaveCov,changeRatio,criticTotal,result",
  ];
  let failed = 0;

  for (const f of files) {
    const c = (await readJson(path.join("eval", "cases", f))) as EvalCase;
    let outcome: CaseOutcome;
    try {
      outcome = await runCase(c);
    } catch (err) {
      failed++;
      console.log(`✗ ${c.name}: ERROR ${(err as Error).message}`);
      rows.push(`${c.name},,,,,,,,ERROR`);
      continue;
    }
    const { qa, criticTotal, failures } = outcome;
    const ok = failures.length === 0;
    if (!ok && !RECORD) failed++;
    const tag = RECORD ? "·" : ok ? "✓" : "✗";
    console.log(
      `${tag} ${c.name}  passed=${qa.passed} blockers=${qa.blockers.length} ` +
        `ats=${qa.atsScore} cov=${qa.keywordCoverage.mustHave.toFixed(2)} ` +
        `change=${qa.changeRatio.toFixed(2)}` +
        (criticTotal !== null ? ` critic=${criticTotal}` : "") +
        (ok || RECORD ? "" : `  FAIL: ${failures.join("; ")}`),
    );
    if (RECORD && qa.blockers.length)
      console.log(`    blockers: ${qa.blockers.map((b) => b.check).join(", ")}`);
    rows.push(
      [
        c.name,
        qa.passed,
        qa.blockers.length,
        qa.warnings.length,
        qa.atsScore,
        qa.keywordCoverage.mustHave.toFixed(2),
        qa.changeRatio.toFixed(2),
        criticTotal ?? "",
        RECORD ? "record" : ok ? "pass" : "fail",
      ].join(","),
    );
  }

  await fs.mkdir(RESULTS_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const csvPath = path.join(RESULTS_DIR, `eval-${stamp}.csv`);
  await fs.writeFile(csvPath, rows.join("\n") + "\n", "utf8");
  console.log(`\nWrote ${csvPath}`);

  if (!RECORD && failed > 0) {
    console.error(`\n${failed} case(s) failed.`);
    process.exit(1);
  }
  console.log(RECORD ? "\nRecorded." : `\nAll ${files.length} case(s) passed.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
