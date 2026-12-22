import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import tailwindcss from '@tailwindcss/vite';
import viteReact from '@vitejs/plugin-react';
import { nitro } from 'nitro/vite';
import { defineConfig } from 'vite';
import { configDefaults } from 'vitest/config';

// One id per `vite build` (or `vite dev` start), shared by the client and server bundles of that build.
const buildId = process.env.TOUR_BUILD_ID ?? new Date().toISOString();
process.env.TOUR_BUILD_ID = buildId;

export default defineConfig({
  define: { __TOUR_BUILD_ID__: JSON.stringify(buildId) },
  server: {
    port: 3000,
  },
  // @ts-expect-error -- vitest 3.2.4 vendors its own older vite typings (pnpm keeps
  // them as a separate nested install from this project's vite@8), so `defineConfig`
  // from 'vite' doesn't structurally recognize vitest's `test` config key here. The
  // value itself is still read correctly at runtime by the Vitest CLI.
  test: {
    // Playwright's own e2e specs live under e2e/ and match Vitest's default
    // *.spec.ts glob too -- exclude them so each runner only picks up its own.
    // plans/ (scratch tests) and .claude/ (worktrees) are git-ignored, not repo code;
    // a scratch test still runs with `pnpm exec vitest run --dir plans <file>`.
    exclude: [...configDefaults.exclude, 'e2e/**', 'plans/**', '.claude/**'],
    // The default 5 s failed healthy tests on a busy machine; a test that waits forever still fails.
    testTimeout: 30_000,
    // One worker per core (the default, less one) slows every test down for about the same total time.
    maxWorkers: '50%',
    // Node 25+ has its own global localStorage, which hides jsdom's in the render
    // checks (its getItem is undefined without a storage file). Switch it off.
    poolOptions: { forks: { execArgv: ['--no-experimental-webstorage'] } },
    setupFiles: ['./src/test-support/yield-between-tests.ts'],
  },
  resolve: {
    tsconfigPaths: true,
  },
  ssr: {
    external: ['firebase-admin', 'firebase-admin/app', 'firebase-admin/database'],
  },
  environments: {
    ssr: {
      build: {
        rollupOptions: {
          external: ['firebase-admin', 'firebase-admin/app', 'firebase-admin/database'],
        },
      },
    },
  },
  // Under Vitest none of the app's build plugins are needed, and TanStack Start's gives the jsdom render checks two
  // copies of React (react-dom sets the hooks dispatcher on the copy the components never import).
  plugins: process.env.VITEST
    ? []
    : [
        tanstackStart(),
        tailwindcss(),
        viteReact(),
        nitro({
          rolldownConfig: {
            external: [/^firebase-admin(?:\/|$)/],
          },
        }),
      ],
});
