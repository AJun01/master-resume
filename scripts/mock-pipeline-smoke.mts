/**
 * ANTHROPIC_MOCK smoke test (roadmap P5). Runs the model-backed pipeline steps
 * in mock mode against the REAL master, then the REAL resolve/render/QA gate —
 * proving the canned outputs produce a valid, QA-passing baseline resume with
 * no API key and no network. Run: ANTHROPIC_MOCK=1 npx tsx scripts/mock-pipeline-smoke.mts
 */
import assert from "node:assert/strict";
import { loadMaster } from "../src/lib/master/validate.ts";
import { analyzeJd } from "../src/lib/ats/jd-analyzer.ts";
import { tailorResume } from "../src/lib/claude/tailor.ts";
import { scoreWithCritic } from "../src/lib/ats/hiring-critic.ts";
import { scoreFit } from "../src/lib/ats/fit-critic.ts";
import { resolveTailor } from "../src/lib/resume/resolve.ts";
import { enforceDensityBudget } from "../src/lib/resume/density.ts";
import { renderResumeHtml, renderResumeText } from "../src/lib/resume/render.ts";
import { runQaGate } from "../src/lib/ats/validate.ts";

assert.equal(process.env.ANTHROPIC_MOCK, "1", "run with ANTHROPIC_MOCK=1");

const master = await loadMaster("user_local");
const jd =
  "We're hiring a full-stack engineer to build React + Node services. " +
  "You'll ship production features, own reliability, and work across the stack.";

const { analysis, usage: uA } = await analyzeJd(jd);
const { result: tailor, usage: uT } = await tailorResume(master, jd, analysis);
let resume = resolveTailor(master, tailor);
resume = enforceDensityBudget(resume, analysis, jd);
const html = await renderResumeHtml(resume);
const txt = renderResumeText(resume);
const qa = await runQaGate({ master, resume, html, analysis });
const critic = await scoreWithCritic({ resumeText: txt });
const fit = await scoreFit({ resumeText: txt, jdText: jd });

const bulletCount = resume.experience.reduce((n, e) => n + e.bullets.length, 0);
console.log(
  `bullets=${bulletCount} ats=${qa.atsScore} passed=${qa.passed} ` +
    `changeRatio=${qa.changeRatio.toFixed(2)} critic=${critic.score.total} fit=${fit.evaluation.fit_score}`,
);
console.log(
  `mock usage: analyze=${uA.input}/${uA.output} tailor=${uT.input}/${uT.output}`,
);

assert.ok(resume.experience.length > 0, "resume has experience entries");
assert.ok(bulletCount > 0, "resume has bullets (baseline restored)");
assert.equal(qa.passed, true, "QA passes on the canned baseline");
assert.ok(uT.input > 0, "mock reports non-zero usage (feeds quotas)");
assert.equal(qa.changeRatio, 0, "baseline preserved → zero change ratio");

console.log("\nmock pipeline smoke: PASS ✓");
