import "./env.mts";
import { backupDatabase } from "../src/lib/db/backup";

const dest = await backupDatabase();
console.log(`Backup (JSON snapshot) written: ${dest}`);
process.exit(0);
