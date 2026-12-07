import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';

await build({
  entryPoints: ['scripts/mesh-vendor.mjs'],
  outfile: 'dist/vendor/mesh-vendor.mjs',
  bundle: true,
  minify: true,
  format: 'esm',
  target: 'es2022',
  legalComments: 'eof'
});

const licenses = await Promise.all(['three', 'fflate'].map(async (name) => {
  const license = await readFile('node_modules/' + name + '/LICENSE', 'utf8');
  return name + '\n' + license.trim();
}));
await writeFile('dist/vendor/LICENSE.txt', licenses.join('\n\n') + '\n');
