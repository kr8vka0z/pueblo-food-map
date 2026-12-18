import path from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// Plain `.test.ts` files that read browser globals (window, document, localStorage,
// matchMedia, WebGL) and run in jsdom alongside `.test.tsx` suites. All other
// `.test.ts` / `.test.mjs` files run in the lighter `node` environment instead of
// paying jsdom startup cost per file.
const JSDOM_TS_TESTS = [
  "src/__tests__/analytics.test.ts",
  "src/__tests__/bottomNavClearance.test.ts",
  "src/__tests__/favorites.test.ts",
  "src/__tests__/posthogObservability.test.ts",
  "src/__tests__/serviceWorker.test.ts",
  "src/__tests__/useDeferredMapLoad.test.ts",
  "src/__tests__/useDeferredMapLoadHold.test.ts",
  "src/__tests__/useGeolocation.test.ts",
  "src/__tests__/useGeolocationRetry.test.ts",
  "src/__tests__/useMapFilters.test.ts",
  "src/__tests__/useMapFiltersSearchSettle.test.ts",
  "src/lib/adminDashboard.test.ts",
  "src/lib/blessingBoxes.test.ts",
  "src/lib/boxStats.test.ts",
  "src/lib/checkinClientToken.test.ts",
  "src/lib/eventPins.test.ts",
  "src/lib/eventStrip.test.ts",
  "src/lib/imageResize.flyer.test.ts",
  "src/lib/imageResize.test.ts",
  "src/lib/overlayRegistry.test.ts",
  "src/lib/overlayStack.test.ts",
  "src/lib/share.test.ts",
  "src/lib/useMediaQuery.test.ts",
  "src/lib/useReviewOutbox.test.ts",
  "src/lib/useWalkingRoute.test.ts",
  "src/lib/webgl.test.ts",
];

const BASE_EXCLUDES = [
  "**/node_modules/**",
  "**/.next/**",
  "**/.claude/**",
  "**/dist/**",
];

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
      // workerd's built-in module doesn't exist in Node; see the stub's header.
      "cloudflare:workers": path.resolve(import.meta.dirname, "./src/lib/testing/cloudflareWorkersStub.ts"),
    },
  },
  test: {
    environment: "node",
    setupFiles: ["./vitest.setup.ts"],
    globals: true,
    testTimeout: 15000,
    exclude: BASE_EXCLUDES,
    projects: [
      {
        extends: true,
        test: {
          name: "jsdom",
          environment: "jsdom",
          include: ["**/*.test.tsx", ...JSDOM_TS_TESTS],
        },
      },
      {
        extends: true,
        test: {
          name: "node",
          exclude: [...BASE_EXCLUDES, "**/*.test.tsx", ...JSDOM_TS_TESTS],
        },
      },
    ],
    coverage: {
      // Reporting only — no global thresholds. A global floor on a solo project
      // rewards junk tests; real coverage lives in required tests per subsystem.
      // See issue #161 (2.3) for the required test areas:
      //   filter/search pipeline, hours logic, 3 API routes, i18n, axe/a11y.
      provider: "v8",
      reporter: ["text", "lcov"],
      include: ["src/**/*.{ts,tsx}"],
      exclude: [
        "src/**/*.test.{ts,tsx}",
        "src/__tests__/**",
        "src/**/*.testutil.ts",
      ],
    },
  },
});
