import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const LIB_DIR = path.join(__dirname, 'lib');

fs.mkdirSync(LIB_DIR, { recursive: true });

// 1. Copy compiled dist/ cases into plugin/lib/bundled-cases.json if available
const distIndexPath = path.join(ROOT_DIR, 'dist', 'index.json');
const distCasesDir = path.join(ROOT_DIR, 'dist', 'cases');
const distStatsPath = path.join(ROOT_DIR, 'dist', 'stats.json');

if (fs.existsSync(distIndexPath) && fs.existsSync(distCasesDir)) {
  const index = JSON.parse(fs.readFileSync(distIndexPath, 'utf8'));
  const stats = fs.existsSync(distStatsPath)
    ? JSON.parse(fs.readFileSync(distStatsPath, 'utf8'))
    : { updatedAt: new Date().toISOString(), cases: {} };
  const fullCases = {};
  for (const item of index.cases ?? []) {
    const fp = path.join(distCasesDir, `${item.id}.json`);
    if (fs.existsSync(fp)) {
      fullCases[item.id] = JSON.parse(fs.readFileSync(fp, 'utf8'));
    }
  }
  fs.writeFileSync(
    path.join(LIB_DIR, 'cases-bundle.json'),
    JSON.stringify({ index, stats, fullCases }),
    'utf8',
  );
}

// 2. Build Node/Cordis host entry (ESM)
await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'index.ts')],
  outfile: path.join(LIB_DIR, 'index.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  external: [
    '@deepseek-ai/cordis',
    '@deepseek-ai/schemastery',
    '@deepseek-ai/dsh-llm',
    '@deepseek-ai/dsh-agent-default-model',
    '@deepseek-ai/dsh-host-webserver',
  ],
});

// 3. Build Browser/DSH client entry wrapped in window.__ModuleLoader__.load(...)
const clientResult = await esbuild.build({
  entryPoints: [path.join(__dirname, 'src', 'client.tsx')],
  bundle: true,
  write: false,
  platform: 'browser',
  format: 'cjs',
  target: 'es2022',
  jsx: 'automatic',
  external: [
    'react',
    'react/jsx-runtime',
    'react-dom',
    '@deepseek-ai/cordis',
    '@deepseek-ai/dsh-client-ui-layout',
    '@deepseek-ai/dsh-client-ui-session',
    '@deepseek-ai/dsh-client-ui-slots',
  ],
});

const rawClientCode = clientResult.outputFiles[0].text;
const wrappedClientCode = `window.__ModuleLoader__.load({
  id: "@onefav/dsh-turtle-soup",
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;
    Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
${rawClientCode}
    return module.exports;
  }
});
`;

fs.writeFileSync(path.join(LIB_DIR, 'client.js'), wrappedClientCode, 'utf8');
console.log('✅ Built plugin/lib/index.js and plugin/lib/client.js');
