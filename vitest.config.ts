import { playwright } from "@vitest/browser-playwright";
import { defineConfig, type Plugin } from "vitest/config";
import type { BrowserCommand } from "vitest/node";
import { resolve } from "path";
import { transform } from "esbuild";

// Oxc (the vite 8 transformer) has no standard-decorator lowering (only
// `legacy`), and Node can't parse `@decorator` syntax — so any test file
// using TC39 decorators (@slot, @reactive, …) is routed through esbuild.
const esbuildDecorators: Plugin = {
  name: "esbuild-standard-decorators",
  enforce: "pre",
  async transform(code, id) {
    if (!/\.tsx?$/.test(id) || id.includes("node_modules")) return;
    if (!/^\s*@[a-zA-Z]/m.test(code)) return;
    const result = await transform(code, {
      loader: id.endsWith(".tsx") ? "tsx" : "ts",
      target: "es2022",
      tsconfigRaw: { compilerOptions: { experimentalDecorators: false } },
    });
    return { code: result.code, map: result.map };
  },
};

/** A decorator at the start of a (possibly indented) line. */
const DECORATOR = /^\s*@[A-Za-z_$]/m;

/** Browser command: emulate media features (color scheme, forced colors, reduced transparency…). */
const emulateMedia: BrowserCommand<[Parameters<import("playwright").Page["emulateMedia"]>[0]]> = async (ctx, media) => {
  if (ctx.provider.name !== "playwright") throw new Error("emulateMedia needs the playwright provider");
  await ctx.page.emulateMedia(media);
};

/** Browser command (Chromium): emulate media features Playwright has no option for, e.g. prefers-reduced-transparency. */
const emulateMediaFeatures: BrowserCommand<[{ name: string; value: string }[]]> = async (ctx, features) => {
  if (ctx.provider.name !== "playwright") throw new Error("emulateMediaFeatures needs the playwright provider");
  const cdp = await ctx.page.context().newCDPSession(ctx.page);
  await cdp.send("Emulation.setEmulatedMedia", { features });
};

export default defineConfig({
  plugins: [
    esbuildDecorators,
    {
      // Oxc passes standard (2023-11) decorators through UNTRANSFORMED
      // and V8 has no native support — `@reactive()` fields would throw
      // `SyntaxError: Invalid or unexpected token` at import. Lower
      // decorator-bearing .ts files with esbuild (which implements the
      // proposal) before oxc sees them.
      name: "lower-standard-decorators",
      async transform(code, id) {
        if (!id.endsWith(".ts") || id.includes("node_modules")) return;
        if (!DECORATOR.test(code)) return;
        const out = await transform(code, {
          loader: "ts",
          target: "es2022",
          sourcemap: true,
        });
        return { code: out.code, map: out.map };
      },
    },
  ],
  // Oxc (vitest 4 / vite 8 default transformer) — configure JSX with our runtime.
  // `runtime` defaults to 'automatic', so only importSource is needed.
  oxc: {
    jsx: {
      importSource: "elements-kit",
    },
  },
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
      "elements-kit/jsx-runtime": resolve(
        __dirname,
        "src/jsx-runtime/index.ts",
      ),
      "elements-kit/jsx-dev-runtime": resolve(
        __dirname,
        "src/jsx-runtime/index.ts",
      ),
    },
  },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "happy-dom",
          include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
          exclude: [
            "**/node_modules/**",
            "**/dist/**",
            "**/playground/**",
            "**/docs/**",
            "**/*.browser.test.ts",
          ],
        },
      },
      {
        // Real-browser interaction/visual tests (Playwright + Chromium): true
        // layout, gestures, top layer — where the overlay's geometry lives.
        extends: true,
        test: {
          name: "browser",
          include: ["src/**/*.browser.test.ts"],
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            commands: { emulateMedia, emulateMediaFeatures },
            instances: [
              { browser: "chromium", viewport: { width: 1280, height: 900 } },
            ],
          },
        },
      },
      {
        // The same layout tests in WebKit (Safari's engine), for the phone-facing components.
        extends: true,
        test: {
          name: "webkit",
          include: [
            "src/ui/toolbar/*.browser.test.ts",
            "src/ui/group/*.browser.test.ts",
            "src/ui/button/*.browser.test.ts",
            "src/ui/overlay/place.browser.test.ts",
            "src/jsx-runtime/select.browser.test.ts",
          ],
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            commands: { emulateMedia, emulateMediaFeatures },
            instances: [
              { browser: "webkit", viewport: { width: 1280, height: 900 } },
            ],
          },
        },
      },
      {
        // Firefox has no scroll-driven animations: only the --scroll-y fallback runs there.
        extends: true,
        test: {
          name: "firefox",
          include: ["src/ui/toolbar/toolbar.scroll-y.browser.test.ts"],
          browser: {
            enabled: true,
            provider: playwright(),
            headless: true,
            instances: [
              { browser: "firefox", viewport: { width: 1280, height: 900 } },
            ],
          },
        },
      },
    ],
    environment: "happy-dom",
    setupFiles: ["./vitest.setup.ts"],
    exclude: [
      "**/node_modules/**",
      "**/dist/**",
      "**/playground/**",
      "**/docs/**",
    ],
  },
});
