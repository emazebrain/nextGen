/**
 * Runs pending migrations in the deploy's build step (this package's "build" script), while the old version is still serving (ADR
 * 0045). A migration that fails ends the build with an error: the deploy is cancelled and the old version stays.
 *
 * Only on Railway: CI, Vercel and a developer's own build never touch a database here.
 *
 * When there is no database address, or the database cannot be reached from here, nothing was tried: the build goes on
 * and the server runs the migrations as it starts.
 */
import { setDefaultResultOrder } from "node:dns";
import { rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { migrate } from "@emb/db";

/** Left in the built image with what happened: "done", "no_address", "unreachable" or "not_railway". No file: the step never ran. /health reports it. */
export const MIGRATED_MARKER = fileURLToPath(new URL("../.migrated-before-deploy", import.meta.url));

export type BuildMigration = "done" | "no_address" | "unreachable" | "not_railway";

export async function migrateBeforeDeploy(url: string | undefined, log: (line: string) => void = console.log): Promise<BuildMigration> {
  if (!url) {
    log("[migrate] no DATABASE_URL in the build: the server will run the migrations as it starts");
    return "no_address";
  }
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 20_000 });
  try {
    await client.connect();
  } catch (err) {
    log(`[migrate] the database cannot be reached from the build (${(err as { code?: string }).code ?? "no code"}): the server will run the migrations as it starts`);
    return "unreachable";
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
    const onRailway = Object.keys(process.env).some((k) => k.startsWith("RAILWAY_"));
    if (!onRailway) console.log("[migrate] not a Railway build: nothing to do");
    writeFileSync(MIGRATED_MARKER, onRailway ? await migrateBeforeDeploy(process.env.DATABASE_URL) : "not_railway");
  } catch (err) {
    console.error(`[migrate] ${(err as Error).message}`);
    console.error("[migrate] the deploy stops here; the version that is running stays");
    process.exit(1);
  }
}
