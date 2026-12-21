import { defineConfig } from 'vite';

// The Desktop part: one CommonJS file beside gui/plugin.toml, as OpenCode Desktop loads it.
// The host provides `@opencode/*` and `@rune/*`; everything else is bundled in.
export default defineConfig({
  build: {
    target: 'es2021',
    outDir: 'gui',
    emptyOutDir: false,
    minify: false,
    lib: { entry: 'src/gui/main.ts', formats: ['cjs'], fileName: () => 'init.js' },
    rollupOptions: {
      external: (id) => /^@(?:opencode|rune)\//.test(id),
      output: { exports: 'default' },
    },
  },
});
