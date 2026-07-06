import "./env.mts";
import { writeSnapshotFile } from "../src/lib/db/backup";

const dest = await writeSnapshotFile();
console.log(`JSON snapshot written: ${dest}`);
process.exit(0);
