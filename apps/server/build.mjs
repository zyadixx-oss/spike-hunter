import { rm } from 'node:fs/promises';
import { build } from 'esbuild';

await rm('dist', { recursive: true, force: true });
await build({
  entryPoints: { index: 'src/index.ts', worker: 'src/backtest/worker.ts', migrate: 'src/cli/migrate.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  // Only our own workspace code is bundled; npm packages are resolved from node_modules.
  plugins: [
    {
      name: 'externalize-packages',
      setup(b) {
        b.onResolve({ filter: /^[^./]/ }, (a) => (a.path.startsWith('@spike/') || a.kind === 'entry-point' ? null : { path: a.path, external: true }));
      },
    },
  ],
});
console.log('server built → dist/');
