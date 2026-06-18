import fs from "node:fs";
import path from "node:path";

const arg = process.argv[2];
if (!arg) {
  console.error(
    "Usage: npm run db:restore -- <path-to-backup.db | snapshot.json>\n" +
      "  • .db   : overwrite the database file (STOP the server first)\n" +
      "  • .json : import a JSON snapshot (replaces all rows)",
  );
  process.exit(1);
}

const src = path.resolve(arg);
if (!fs.existsSync(src)) {
  console.error(`File not found: ${src}`);
  process.exit(1);
}

if (src.endsWith(".json")) {
  const { importSnapshot } = await import("../src/lib/db/backup");
  const snapshot = JSON.parse(fs.readFileSync(src, "utf8"));
  await importSnapshot(snapshot);
  console.log(`Restored from JSON snapshot: ${src}`);
} else if (src.endsWith(".db")) {
  const { restoreFromDbFile } = await import("../src/lib/db/backup");
  restoreFromDbFile(src);
  console.log(
    `Restored database file from: ${src}\n(Make sure the server was stopped during restore.)`,
  );
} else {
  console.error("Unsupported file type. Use a .db or .json backup.");
  process.exit(1);
}
process.exit(0);
