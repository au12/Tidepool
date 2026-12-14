// Bundles the server (and the shared contract) into dist/index.js (plus the tiny dist/supervisor.js that restarts it on request).
// Third-party packages stay external and are installed in the runtime image.
import { build } from 'esbuild';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

await build({
  entryPoints: ['src/index.ts', 'src/supervisor.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  sourcemap: true,
  packages: 'external',
  // Inline the workspace package; everything else resolves from node_modules.
  alias: { '@tidepool/shared': '../shared/src/index.ts' },
  define: { __TIDEPOOL_VERSION__: JSON.stringify(process.env.TIDEPOOL_VERSION || pkg.version) },
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
});
