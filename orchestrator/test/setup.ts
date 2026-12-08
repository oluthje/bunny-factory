// Runs before each test file (vitest.config.ts). Gives the file a data directory of its own, so no
// two test files open and migrate one SQLite file at once: with the shared `./data`, the workers
// raced to create its tables and one lost with "table … already exists". It also keeps the tests
// out of the data directory `npm run dev` uses.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll } from "vitest";

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "bunny-factory-test-"));
process.env.DATA_DIR = dataDir;

afterAll(() => fs.rmSync(dataDir, { recursive: true, force: true }));
