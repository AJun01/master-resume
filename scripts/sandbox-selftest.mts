/** Sandbox naming self-test (pure). Run: npx tsx scripts/sandbox-selftest.mts */
import assert from "node:assert/strict";
import {
  isSafeVersionName,
  parseVersionFile,
  printFileName,
} from "../src/lib/sandbox/naming.ts";

let n = 0;
const ok = (l: string) => (n++, console.log(`  ✓ ${l}`));
const B = "Resume_Yujun_Liu";

// full M.D.YY
const a = parseVersionFile("Resume_Yujun_Liu_2.13.26.pdf", B)!;
assert.equal(a.label, "2.13.26");
assert.equal(a.date?.toISOString().slice(0, 10), "2026-02-13");
ok("M.D.YY parsed");

// year-less M.D uses mtime year
const b = parseVersionFile("Resume_Yujun_Liu_5.25.pdf", B, 2026)!;
assert.equal(b.date?.toISOString().slice(0, 10), "2026-05-25");
ok("M.D + mtime year");

// the one-off colon variant
const c = parseVersionFile("Resume_Yujun_Liu_10:7.pdf", B, 2025)!;
assert.equal(c.date?.toISOString().slice(0, 10), "2025-10-07");
ok("M:D colon variant tolerated");

// undated original
const d = parseVersionFile("Resume_Yujun_Liu.pdf", B)!;
assert.equal(d.label, null);
ok("undated original recognized");

// non-siblings ignored (other resumes in the folder)
assert.equal(parseVersionFile("AI_Resume_Yujun_Liu.pdf", B), null);
assert.equal(parseVersionFile("Resume_Yujun_Liu_1.11.26.html", B), null);
assert.equal(parseVersionFile("Resume_Yujun_Liu_notadate.pdf", B), null);
assert.equal(parseVersionFile("Resume_Yujun_Liu_13.40.26.pdf", B), null); // month 13 invalid
ok("non-siblings/invalid dates ignored");

// today's print name
assert.equal(printFileName(new Date(2026, 6, 16), B), "Resume_Yujun_Liu_7.16.26.pdf");
assert.equal(printFileName(new Date(2026, 0, 6), B), "Resume_Yujun_Liu_1.6.26.pdf");
ok("printFileName matches the manual convention");

// file-serving safety
assert.equal(isSafeVersionName("Resume_Yujun_Liu_2.13.26.pdf"), true);
assert.equal(isSafeVersionName("Resume_Yujun_Liu_10:7.pdf"), true);
assert.equal(isSafeVersionName("../../etc/passwd"), false);
assert.equal(isSafeVersionName("a/b.pdf"), false);
assert.equal(isSafeVersionName("x.html"), false);
ok("version-name allow-list blocks traversal/non-pdf");

console.log(`\nsandbox self-test: ${n} groups passed ✓`);
