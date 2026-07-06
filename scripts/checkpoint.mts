console.log(
  "db:checkpoint is obsolete: the app runs on Postgres (Neon) since roadmap " +
    "Phase 1, and Neon owns physical durability (PITR). Use db:snapshot for " +
    "portable JSON exports.",
);
process.exit(0);
