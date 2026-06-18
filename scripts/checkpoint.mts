import { checkpoint } from "../src/lib/db/index";

checkpoint();
console.log("WAL checkpoint complete — app.db is now self-contained.");
process.exit(0);
