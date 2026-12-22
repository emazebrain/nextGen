/**
 * Runs pending migrations in the deploy's build step (nixpacks.toml), while the old version is still serving (ADR
 * 0045). A migration that fails ends the build with an error: the deploy is cancelled and the old version stays.
 *
 * When there is no database address, or the database cannot be reached from here, nothing was tried: the build goes on
 * and the server runs the migrations as it starts.
 */
import { setDefaultResultOrder } from "node:dns";
import { rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrate } from "@emb/db";

/** Left in the built image once the migrations are in place; /health reports it. */
export const MIGRATED_MARKER = fileURLToPath(new URL("../.migrated-before-deploy", import.meta.url));

export async function migrateBeforeDeploy(url: string | undefined, log: (line: string) => void = console.log): Promise<"done" | "skipped"> {
  if (!url) {
    log("[migrate] no DATABASE_URL in the build: the server will run the migrations as it starts");
    return "skipped";
  }
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 20_000 });
  try {
    await client.connect();
  } catch (err) {
    log(`[migrate] the database cannot be reached from the build (${(err as { code?: string }).code ?? "no code"}): the server will run the migrations as it starts`);
    return "skipped";
  }
  try {
    const applied = await migrate(client);
    log(applied.length ? `[migrate] applied: ${applied.join(", ")}` : "[migrate] up to date");
    return "done";
  } finally {
    await client.end();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // As in server.ts: Railway has no outbound IPv6.
  setDefaultResultOrder("ipv4first");
  rmSync(MIGRATED_MARKER, { force: true });
  try {
    if ((await migrateBeforeDeploy(process.env.DATABASE_URL)) === "done") writeFileSync(MIGRATED_MARKER, "");
  } catch (err) {
    console.error(`[migrate] ${(err as Error).message}`);
    console.error("[migrate] the deploy stops here; the version that is running stays");
    process.exit(1);
  }
}
