import { build } from 'esbuild';
import { writeFileSync, mkdirSync } from 'node:fs';
const result = await build({
  entryPoints: ['webview-ui/src/room3d/demo/Tour.tsx'],
  bundle: true,
  jsx: 'automatic',
  minify: true,
  write: false,
  outfile: 'dist/show.js',
  define: { 'process.env.NODE_ENV': '"production"' },
});
const get = (ext) => result.outputFiles.find((f) => f.path.endsWith(ext)).text;
mkdirSync('dist', { recursive: true });
writeFileSync(
  'dist/tour.html',
  `<!doctype html><html lang="fr"><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline';style-src 'unsafe-inline';img-src data:;connect-src 'none'"><title>Solistern · Visite guidée</title><style>${get('.css')}</style><body><div id="root"></div><script>${get('.js')}</script></body></html>`,
);
