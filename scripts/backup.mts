import { backupDatabase } from "../src/lib/db/backup";

const dest = await backupDatabase();
console.log(`Backup written: ${dest}`);
process.exit(0);
