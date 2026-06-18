import { writeSnapshotFile } from "../src/lib/db/backup";

const dest = writeSnapshotFile();
console.log(`JSON snapshot written: ${dest}`);
process.exit(0);
