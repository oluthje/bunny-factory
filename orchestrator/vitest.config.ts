// Vitest's configuration. Its one job: test/setup.ts runs before every test file.
import { defineConfig } from "vitest/config";

export default defineConfig({ test: { setupFiles: ["./test/setup.ts"] } });
