import "./env.mts";
import { pushLocalProfileToDb } from "../src/lib/profile/store";

await pushLocalProfileToDb();
console.log(
  "Local profile/ (master.json, resume.html, style.css, character.md) " +
    "pushed to the local user's user_profiles row. Deployments read this row.",
);
process.exit(0);
