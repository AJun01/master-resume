/**
 * Scaffold the git-ignored profile/ directory.
 *  - Migrates legacy root-level master.json / resume.html / style.css if found.
 *  - Copies character.md template from profile.example/ if missing.
 * Idempotent: never overwrites existing profile files.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const PROFILE = process.env.PROFILE_DIR
  ? path.resolve(process.env.PROFILE_DIR)
  : path.join(ROOT, "profile");
const EXAMPLE = path.join(ROOT, "profile.example");
const PERSONAL = ["master.json", "resume.html", "style.css"];

fs.mkdirSync(PROFILE, { recursive: true });

let migrated = 0;
for (const f of PERSONAL) {
  const legacy = path.join(ROOT, f);
  const dest = path.join(PROFILE, f);
  if (fs.existsSync(dest)) continue;
  if (fs.existsSync(legacy)) {
    fs.copyFileSync(legacy, dest);
    migrated++;
    console.log(`migrated legacy ./${f} → profile/${f} (root copy left in place; delete it once verified)`);
  } else {
    console.log(`profile/${f} — MISSING. Provide your own (see profile.example/README.md).`);
  }
}

const charDest = path.join(PROFILE, "character.md");
if (!fs.existsSync(charDest)) {
  fs.copyFileSync(path.join(EXAMPLE, "character.md"), charDest);
  console.log("created profile/character.md from template — edit it with YOUR character profile.");
}

console.log(
  migrated > 0
    ? "\nProfile initialized (legacy files migrated)."
    : "\nProfile scaffolded. Fill in the missing files before running the app.",
);
