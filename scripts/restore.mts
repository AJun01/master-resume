import "./env.mts";
import fs from "node:fs";
import path from "node:path";

const arg = process.argv[2];
if (!arg) {
  console.error(
    "Usage: npm run db:restore -- <snapshot.json>\n" +
      "  Imports a JSON snapshot (replaces all rows; a safety snapshot is taken first).\n" +
      "  Legacy .db files: run `npm run db:migrate-data` instead.",
  );
  process.exit(1);
}

const src = path.resolve(arg);
if (!fs.existsSync(src)) {
  console.error(`File not found: ${src}`);
  process.exit(1);
}
if (!src.endsWith(".json")) {
  console.error(
    "Only JSON snapshots are restorable in the Postgres era. " +
      "For a legacy sqlite .db, use `npm run db:migrate-data`.",
  );
  process.exit(1);
}

const { importSnapshot } = await import("../src/lib/db/backup");
const snapshot = JSON.parse(fs.readFileSync(src, "utf8"));
await importSnapshot(snapshot);
console.log(`Restored from JSON snapshot: ${src}`);
process.exit(0);
