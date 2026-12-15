import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { access, readFile, writeFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { build, transform } from 'esbuild';
import { rollup } from 'rollup';

const root = resolve(import.meta.dirname, '..');
const reportPath = resolve(root, 'docs/tree-shaking.md');
const packageJson = JSON.parse(await readFile(resolve(root, 'package.json'), 'utf8'));
const external = [
  'react',
  'react/*',
  '@mui/material',
  '@mui/material/*',
  '@emotion/*',
];

const packageSubpath = (specifier) => {
  if (specifier === packageJson.name) return '.';
  const prefix = `${packageJson.name}/`;
  return specifier.startsWith(prefix) ? `./${specifier.slice(prefix.length)}` : undefined;
};

/** Force esbuild onto one published condition so both graphs are audited. */
const publishedConditionPlugin = (condition) => ({
  name: `published-${condition}-condition`,
  setup(builder) {
    builder.onResolve({ filter: /^boracaya-shared(?:\/.*)?$/ }, ({ path }) => {
      const subpath = packageSubpath(path);
      const entry = subpath && packageJson.exports[subpath];
      assert(entry && typeof entry === 'object', `fixture imports unsupported subpath ${path}`);
      assert(typeof entry[condition] === 'string', `${path} lacks published ${condition} target`);
      return { path: resolve(root, entry[condition]) };
    });
  },
});

const bundle = async (fixture, { condition = 'import', platform = 'browser' } = {}) => {
  const result = await build({
    absWorkingDir: root,
    entryPoints: [resolve(root, 'fixtures/consumers', fixture)],
    bundle: true,
    write: false,
    metafile: true,
    minify: true,
    treeShaking: true,
    format: 'esm',
    platform,
    target: 'es2018',
    external,
    plugins: [publishedConditionPlugin(condition)],
    logLevel: 'silent',
  });
  const output = result.outputFiles[0].contents;
  return {
    bytes: output.byteLength,
    gzipBytes: gzipSync(output).byteLength,
    code: new TextDecoder().decode(output),
    inputs: Object.keys(result.metafile.inputs).map((path) => path.replaceAll('\\', '/')),
  };
};

const hasInput = (result, suffix) => {
  const normalized = suffix.replace(/^\/+/, '');
  return result.inputs.some((path) => path === normalized || path.endsWith(`/${normalized}`));
};

const assertInputs = (result, suffixes, label) => {
  for (const suffix of suffixes) {
    assert(hasInput(result, suffix), `${label} must retain ${suffix}`);
  }
};

const assertNoInputs = (result, suffixes, label) => {
  for (const suffix of suffixes) {
    assert(!hasInput(result, suffix), `${label} unexpectedly retained ${suffix}`);
  }
};

const sharedInputCount = (result) => result.inputs.filter((path) =>
  path.startsWith('dist/') || path.includes('/dist/')).length;

const bothConditions = async (fixture, options = {}) => ({
  esm: await bundle(fixture, { ...options, condition: 'import' }),
  cjs: await bundle(fixture, { ...options, condition: 'require' }),
});

/**
 * A code-split ESM build the way the apps' Vite builds split (Rollup): one
 * entry with a dynamic import. A module goes to ONE chunk, so a module the
 * eager graph and a lazy route both reach is loaded eagerly whole. Returns what
 * the entry loads up front (the entry and the chunks it statically imports)
 * and what only the lazy route loads, as module paths and code.
 */
const splitBuild = async (fixture) => {
  const fixtures = resolve(root, 'fixtures/consumers');
  const result = await rollup({
    input: resolve(fixtures, fixture),
    external: (id) => external.some((pattern) => (pattern.endsWith('/*')
      ? id.startsWith(pattern.slice(0, -1)) : id === pattern)),
    // package.json says `sideEffects: false`; Vite honours it, so this does too.
    treeshake: { moduleSideEffects: (id) => !id.includes('/dist/') },
    onwarn: () => {},
    plugins: [{
      name: 'published-import-condition',
      resolveId(source, importer) {
        const subpath = packageSubpath(source);
        if (subpath) return resolve(root, packageJson.exports[subpath].import);
        if (source.startsWith('./') && importer?.startsWith(fixtures)) return resolve(fixtures, `${source}.ts`);
        return null;
      },
      async transform(code, id) {
        return id.endsWith('.ts') ? (await transform(code, { loader: 'ts', format: 'esm' })).code : null;
      },
    }],
  });
  const { output } = await result.generate({ format: 'es' });
  const chunks = new Map(output.filter((o) => o.type === 'chunk').map((c) => [c.fileName, c]));
  const entry = [...chunks.values()].find((c) => c.isEntry);
  const eager = new Set();
  const visit = (name) => {
    if (eager.has(name)) return;
    eager.add(name);
    for (const next of chunks.get(name).imports) visit(next);
  };
  visit(entry.fileName);
  const side = (names) => ({
    modules: names.flatMap((n) => Object.keys(chunks.get(n).modules)).map((m) => m.replaceAll('\\', '/')),
    code: names.map((n) => chunks.get(n).code).join('\n'),
  });
  return {
    eager: side([...eager]),
    lazy: side([...chunks.keys()].filter((n) => !eager.has(n))),
  };
};

const legacy = await bundle('legacy-shore-root.ts', { condition: 'require' });
const bootstrap = await bothConditions('shore-bootstrap.ts');
const identity = await bothConditions('shore-identity.ts');
const shoreForms = await bothConditions('shore-forms.ts');
const valetBrowser = await bothConditions('valet-browser.ts');
const valetForms = await bothConditions('valet-forms.ts');
const nodeSurface = await bothConditions('valet-node.ts', { platform: 'node' });
const switchboard = await bothConditions('valet-switchboard.ts');
const guestSession = await splitBuild('shore-guest-session.ts');

// Admin endpoint code is marked by api.ts's own names — the ApiConstants
// ADMIN_EVENTS getter and an admin-only route — not by the `valet-api` host
// string: apiHosts.ts names that host in its token allowlist and legitimately
// ships with the data layer (shared#199).
const ADMIN_ENDPOINT_CODE = /ADMIN_EVENTS|scramble\/send/;

assertInputs(legacy, [
  '/dist/StageFormRenderer.js',
  '/dist/WizardShell.js',
  '/dist/api.js',
], 'legacy CommonJS root');
assert.match(legacy.code, ADMIN_ENDPOINT_CODE, 'legacy root must demonstrate retained admin endpoint code');

for (const [condition, result] of Object.entries(bootstrap)) {
  const prefix = condition === 'esm' ? '/dist/esm' : '/dist';
  assertInputs(result, [
    `${prefix}/publicApi.js`,
    `${prefix}/authToken.js`,
  ], `${condition.toUpperCase()} bootstrap`);
  assertNoInputs(result, [
    `${prefix}/api.js`,
    `${prefix}/auth.js`,
    `${prefix}/StageFormRenderer.js`,
    `${prefix}/WizardShell.js`,
    `${prefix}/ErrorBoundary.js`,
    `${prefix}/GoogleSignInButton.js`,
  ], `${condition.toUpperCase()} bootstrap`);
  assert.doesNotMatch(result.code, /@mui|accounts\.google\.com\/gsi/);
  assert.doesNotMatch(result.code, ADMIN_ENDPOINT_CODE);
}
assert(
  bootstrap.esm.gzipBytes < legacy.gzipBytes * 0.5,
  `ESM bootstrap gzip must be less than half the legacy root (${bootstrap.esm.gzipBytes} vs ${legacy.gzipBytes})`,
);
assert(
  bootstrap.esm.gzipBytes < bootstrap.cjs.gzipBytes * 0.5,
  `ESM bootstrap gzip must be less than half the granular CommonJS build (${bootstrap.esm.gzipBytes} vs ${bootstrap.cjs.gzipBytes})`,
);

assertInputs(identity.esm, [
  '/dist/esm/authToken.js',
  '/dist/esm/guestAuth.js',
  '/dist/esm/publicApi.js',
], 'actual Shore ESM identity');
assertNoInputs(identity.esm, [
  '/dist/esm/api.js',
  '/dist/esm/GoogleSignInButton.js',
], 'actual Shore ESM identity');
assert.doesNotMatch(
  identity.esm.code,
  /@mui|accounts\.google\.com\/gsi|from\s*["']react["']/,
);
assert.doesNotMatch(identity.esm.code, ADMIN_ENDPOINT_CODE);

// The compatibility identity barrel legitimately loads auth.js because it
// publishes initAuth/signOut as well as token calls. It must still exclude all
// admin/API and React UI implementation.
assertInputs(identity.cjs, [
  '/dist/auth.js',
  '/dist/authToken.js',
  '/dist/guestAuth.js',
  '/dist/publicApi.js',
], 'actual Shore CommonJS identity');
assertNoInputs(identity.cjs, [
  '/dist/api.js',
  '/dist/GoogleSignInButton.js',
  '/dist/StageFormRenderer.js',
  '/dist/WizardShell.js',
], 'actual Shore CommonJS identity');
assert.doesNotMatch(identity.cjs.code, /@mui|from\s*["']react["']/);
assert.doesNotMatch(identity.cjs.code, ADMIN_ENDPOINT_CODE);

for (const [consumer, variants] of [
  ['Shore forms', shoreForms],
  ['Valet forms', valetForms],
]) {
  for (const [condition, result] of Object.entries(variants)) {
    const prefix = condition === 'esm' ? '/dist/esm' : '/dist';
    assertInputs(result, [
      `${prefix}/StageFormRenderer.js`,
      `${prefix}/WizardShell.js`,
    ], `${consumer} ${condition.toUpperCase()}`);
    assertNoInputs(result, [
      `${prefix}/api.js`,
      `${prefix}/publicApi.js`,
      `${prefix}/auth.js`,
      `${prefix}/authToken.js`,
    ], `${consumer} ${condition.toUpperCase()}`);
    assert.match(result.code, /@mui\/material/);
    assert.doesNotMatch(result.code, ADMIN_ENDPOINT_CODE);
  }
}

for (const [condition, result] of Object.entries(valetBrowser)) {
  const prefix = condition === 'esm' ? '/dist/esm' : '/dist';
  assertInputs(result, [`${prefix}/api.js`], `Valet browser ${condition.toUpperCase()}`);
  assertNoInputs(result, [
    `${prefix}/auth.js`,
    `${prefix}/browser.js`,
    `${prefix}/ErrorBoundary.js`,
    `${prefix}/GoogleSignInButton.js`,
    `${prefix}/StageFormRenderer.js`,
    `${prefix}/WizardShell.js`,
  ], `Valet browser ${condition.toUpperCase()}`);
  assert.match(result.code, ADMIN_ENDPOINT_CODE);
  assert.doesNotMatch(result.code, /@mui|from\s*["']react["']/);
}

for (const [condition, result] of Object.entries(nodeSurface)) {
  const prefix = condition === 'esm' ? '/dist/esm' : '/dist';
  assertNoInputs(result, [
    `${prefix}/auth.js`,
    `${prefix}/authToken.js`,
    `${prefix}/browser.js`,
    `${prefix}/ErrorBoundary.js`,
    `${prefix}/GoogleSignInButton.js`,
    `${prefix}/StageFormRenderer.js`,
    `${prefix}/WizardShell.js`,
  ], `Node surface ${condition.toUpperCase()}`);
  assert.doesNotMatch(result.code, /@mui|from\s*["']react["']/);
}

// The consoles' design tokens are pure constants: the graph is the entry and
// the token module and nothing else, so importing the face never drags in an
// endpoint, the identity client, a DOM adapter, React, or MUI.
for (const [condition, result] of Object.entries(switchboard)) {
  const prefix = condition === 'esm' ? '/dist/esm' : '/dist';
  const label = `Switchboard ${condition.toUpperCase()}`;
  assertInputs(result, [
    `${prefix}/entries/switchboard.js`,
    `${prefix}/switchboardTokens.js`,
  ], label);
  assert.equal(sharedInputCount(result), 2, `${label} retained more than the entry and the token module`);
  assert.match(result.code, /#f04e23/, `${label} must retain the Bench accent`);
  assert.doesNotMatch(result.code, /@mui|from\s*["']react["']/);
  assert.doesNotMatch(result.code, ADMIN_ENDPOINT_CODE);
}

// shared#219: the Google link (claimIdentity, unlinkIdentity) and the event
// day's window (eventDayWindow) are their own modules, so a guest page that
// loads only the session helpers and a date formatter eagerly, and reaches them
// through a lazy route, loads them only there.
{
  const hasModule = (side, suffix) => side.modules.some((m) => m.endsWith(suffix));
  const LINK_CODE = /PREVIOUS_ACCOUNT_REQUIRED|CREDENTIAL_MISMATCH/;
  const DAY_WINDOW_CODE = /does not exist in timezone/;
  for (const suffix of ['/dist/esm/guestAuth.js', '/dist/esm/eventDate.js']) {
    assert(hasModule(guestSession.eager, suffix), `the guest session graph must load ${suffix} eagerly`);
  }
  for (const suffix of ['/dist/esm/identityLink.js', '/dist/esm/eventDayWindow.js']) {
    assert(!hasModule(guestSession.eager, suffix), `the guest session graph loads ${suffix} eagerly`);
    assert(hasModule(guestSession.lazy, suffix), `the lazy link route must load ${suffix}`);
  }
  assert.doesNotMatch(guestSession.eager.code, LINK_CODE, 'claim or unlink code reached the eager graph');
  assert.doesNotMatch(guestSession.eager.code, DAY_WINDOW_CODE, 'eventDayWindow reached the eager graph');
  assert.match(guestSession.lazy.code, LINK_CODE);
  assert.match(guestSession.lazy.code, DAY_WINDOW_CODE);
}

const expectedSubpaths = [
  '.',
  './api',
  './bootstrap',
  './browser',
  './client',
  './dist/about',
  './dist/about.js',
  './dist/eventDate',
  './dist/eventDate.js',
  './dist/routes',
  './dist/routes.js',
  './domain',
  './forms',
  './hooks',
  './identity',
  './node',
  './package.json',
  './switchboard',
  './ui',
];
assert.equal(packageJson.version, '15.1.0');
assert.equal(packageJson.sideEffects, false);
assert.deepEqual(Object.keys(packageJson.exports).sort(), expectedSubpaths);
assert(!Object.keys(packageJson.exports).some((key) => key.includes('*')), 'exports must stay explicit');
assert.equal(packageJson.scripts.clean, 'node scripts/clean-dist.mjs');
assert.match(
  packageJson.scripts.build,
  /^npm run clean && npm run build:cjs/,
  'the full build must clean all dist output before CommonJS compilation',
);

for (const [subpath, conditions] of Object.entries(packageJson.exports)) {
  if (subpath === './package.json') continue;
  for (const condition of ['types', 'import', 'require']) {
    assert(typeof conditions[condition] === 'string', `${subpath} lacks ${condition}`);
    await access(resolve(root, conditions[condition]));
  }
}

const typeMappings = packageJson.typesVersions?.['*'];
assert(typeMappings && typeof typeMappings === 'object', 'typesVersions must publish a catch-all compiler range');
assert.deepEqual(Object.keys(packageJson.typesVersions), ['*'], 'typesVersions compiler ranges changed');
const typeBearingSubpaths = expectedSubpaths.filter((subpath) =>
  subpath !== '.' && subpath !== './package.json');
assert.deepEqual(
  Object.keys(typeMappings).sort(),
  typeBearingSubpaths.map((subpath) => subpath.slice(2)).sort(),
  'typesVersions must map every supported type-bearing subpath exactly',
);
for (const subpath of typeBearingSubpaths) {
  const expectedType = packageJson.exports[subpath].types.replace(/^\.\//, '');
  const mapping = typeMappings[subpath.slice(2)];
  assert.deepEqual(mapping, [expectedType], `${subpath} typesVersions target drifted from exports.types`);
  await access(resolve(root, expectedType));
}

const require = createRequire(import.meta.url);
const runtimeModules = new Map();
for (const subpath of expectedSubpaths.filter((value) => value !== './package.json')) {
  const specifier = subpath === '.'
    ? packageJson.name
    : `${packageJson.name}/${subpath.slice(2)}`;
  const cjs = require(specifier);
  const esm = await import(specifier);
  assert.equal(typeof cjs, 'object', `${specifier} did not resolve through require`);
  assert.equal(typeof esm, 'object', `${specifier} did not resolve through import`);
  runtimeModules.set(subpath, { cjs, esm });
}

const { cjs: cjsRoot, esm: esmRoot } = runtimeModules.get('.');
const { cjs: cjsBootstrap, esm: esmBootstrap } = runtimeModules.get('./bootstrap');
const { esm: esmNode } = runtimeModules.get('./node');

assert.equal(typeof cjsRoot.StageFormRenderer, 'function');
assert.equal(typeof esmRoot.StageFormRenderer, 'function');
assert.equal(typeof cjsBootstrap.GuestEventApi.momentsPublic, 'function');
assert.equal(typeof esmBootstrap.GuestEventApi.momentsPublic, 'function');
assert.equal(typeof esmNode.AdminEventApi.config, 'function');

{
  const { cjs, esm } = runtimeModules.get('./switchboard');
  for (const [label, surface] of [['CJS', cjs], ['ESM', esm]]) {
    assert.deepEqual(
      Object.keys(surface).filter((name) => name !== 'default' && name !== '__esModule').sort(),
      ['SWITCHBOARD_BODY_FONT', 'SWITCHBOARD_DATA_FONT', 'SWITCHBOARD_DISPLAY_FONT', 'SWITCHBOARD_TOKENS'],
      `./switchboard ${label} runtime surface drifted`,
    );
    assert.deepEqual(Object.keys(surface.SWITCHBOARD_TOKENS).sort(), ['arcade', 'bench'], `./switchboard ${label} faces drifted`);
  }
}
for (const subpath of ['./dist/routes', './dist/routes.js']) {
  const { cjs, esm } = runtimeModules.get(subpath);
  assert.equal(typeof cjs.ApiRoutes, 'object', `${subpath} CJS alias lacks ApiRoutes`);
  assert.equal(typeof esm.ApiRoutes, 'object', `${subpath} ESM alias lacks ApiRoutes`);
}
for (const subpath of ['./dist/about', './dist/about.js']) {
  const { cjs, esm } = runtimeModules.get(subpath);
  assert.equal(typeof cjs.ABOUT_SCHEMA, 'object', `${subpath} CJS alias lacks ABOUT_SCHEMA`);
  assert.equal(typeof esm.ABOUT_SCHEMA, 'object', `${subpath} ESM alias lacks ABOUT_SCHEMA`);
}
for (const subpath of ['./dist/eventDate', './dist/eventDate.js']) {
  const { cjs, esm } = runtimeModules.get(subpath);
  assert.equal(typeof cjs.formatEventDate, 'function', `${subpath} CJS alias lacks formatEventDate`);
  assert.equal(typeof esm.formatEventDate, 'function', `${subpath} ESM alias lacks formatEventDate`);
  // Since 15.0 the eventDate module does not re-export eventDayWindow (domain, node and the
  // root export it from its own module), so the module has no import of eventDayWindow.js.
  assert(!('eventDayWindow' in cjs), `${subpath} CJS alias re-exports eventDayWindow`);
  assert(!('eventDayWindow' in esm), `${subpath} ESM alias re-exports eventDayWindow`);
}
// Nor does it import eventDayWindow.js for its own use, directly or through another module:
// any such import, not only a re-export, stopped Rolldown merging the common chunks of an
// app that formats dates up front and calls eventDayWindow only from a lazy route. The
// split build above cannot see one, because Rollup drops an import whose name goes unused.
for (const [format, entry, importPattern] of [
  ['CJS', 'dist/eventDate.js', /\brequire\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g],
  ['ESM', 'dist/esm/eventDate.js', /\b(?:from|import)\s*\(?\s*["'](\.{1,2}\/[^"']+)["']/g],
]) {
  // Every module the entry reaches through relative imports, with the path that reaches it.
  const trails = new Map([[resolve(root, entry), [entry]]]);
  for (const [file, trail] of trails) {
    for (const [, specifier] of (await readFile(file, 'utf8')).matchAll(importPattern)) {
      const target = require.resolve(specifier, { paths: [dirname(file)] });
      if (!trails.has(target)) trails.set(target, [...trail, relative(root, target).split(sep).join('/')]);
    }
  }
  const reached = trails.get(resolve(root, dirname(entry), 'eventDayWindow.js'));
  assert(!reached, `the ${format} eventDate module imports eventDayWindow.js (${reached?.join(' -> ')}); ` +
    'it must not, even for its own use: a caller that needs the day window imports eventDayWindow itself');
}

const legacyRootExports = JSON.parse(
  await readFile(resolve(root, 'fixtures/contracts/root-runtime-exports.json'), 'utf8'),
);
const currentRootExports = new Set(Object.keys(cjsRoot));
const missingRootExports = legacyRootExports.filter((name) => !currentRootExports.has(name));
assert.deepEqual(missingRootExports, [], `root compatibility exports missing: ${missingRootExports.join(', ')}`);

const npmCli = process.env.npm_execpath;
assert(npmCli, 'npm_execpath is unavailable; run this export audit through an npm script');
const packResult = JSON.parse(execFileSync(
  process.execPath,
  [npmCli, 'pack', '--dry-run', '--json'],
  { cwd: root, encoding: 'utf8' },
))[0];
assert.equal(packResult.version, packageJson.version, 'npm pack version differs from package.json');
const packedFiles = new Set(packResult.files.map(({ path }) => path));
assert(
  ![...packedFiles].some((path) => path.startsWith('dist/esm/') && path.endsWith('.d.ts')),
  'pack must not include unreferenced ESM declarations',
);
for (const field of ['main', 'module', 'types']) {
  assert(packedFiles.has(packageJson[field]), `pack omits package.${field} target ${packageJson[field]}`);
}
for (const conditions of Object.values(packageJson.exports)) {
  if (typeof conditions === 'string') {
    assert(packedFiles.has(conditions.replace(/^\.\//, '')), `pack omits ${conditions}`);
    continue;
  }
  for (const target of Object.values(conditions)) {
    assert(packedFiles.has(target.replace(/^\.\//, '')), `pack omits ${target}`);
  }
}
for (const targets of Object.values(typeMappings)) {
  for (const target of targets) {
    assert(packedFiles.has(target), `pack omits typesVersions target ${target}`);
  }
}
for (const requiredFile of [
  'dist/authToken.js',
  'dist/publicApi.js',
  'dist/esm/authToken.js',
  'dist/esm/publicApi.js',
  'dist/esm/package.json',
  'docs/tree-shaking.md',
  'docs/renderer-message-migration.md',
  // The vector tables the platform's own tests read from the installed package.
  'src/eventFieldVectors.json',
  'src/scrubVectors.json',
]) {
  assert(packedFiles.has(requiredFile), `pack omits ${requiredFile}`);
}

const reduction = Math.round((1 - bootstrap.esm.gzipBytes / legacy.gzipBytes) * 1000) / 10;
const report = `# Tree-shaking evidence\n\n` +
  `Generated by \`npm run build\` from the committed consumer fixtures. Peer UI packages are external in every measurement so this compares shared-package retention rather than framework versions.\n\n` +
  `| Consumer fixture | Published condition | Raw bytes | Gzip bytes | Shared inputs |\n` +
  `| --- | --- | ---: | ---: | ---: |\n` +
  `| Shore bootstrap through legacy root | CommonJS | ${legacy.bytes} | ${legacy.gzipBytes} | ${sharedInputCount(legacy)} |\n` +
  `| Shore bootstrap through granular subpath | ESM | ${bootstrap.esm.bytes} | ${bootstrap.esm.gzipBytes} | ${sharedInputCount(bootstrap.esm)} |\n` +
  `| Shore bootstrap through granular subpath | CommonJS | ${bootstrap.cjs.bytes} | ${bootstrap.cjs.gzipBytes} | ${sharedInputCount(bootstrap.cjs)} |\n\n` +
  `The granular ESM bootstrap is **${reduction}% smaller gzip** in this controlled fixture.\n\n` +
  `Verified boundaries:\n\n` +
  `- Both published conditions of \`boracaya-shared/bootstrap\` retain the split public endpoint and token helpers while excluding the monolithic admin API, GIS loader, React, MUI, ErrorBoundary, GoogleSignInButton, StageFormRenderer, and WizardShell.\n` +
  `- Shore's actual \`identity\` calls (including no-event login, claim, linked-email lookup, session refresh, unlink, Google-token reads, and guest headers) exclude admin endpoints and UI; the ESM graph also tree-shakes the unused GIS loader.\n` +
  `- A code-split guest page (Rollup, as the apps' Vite builds split) that loads the guest session helpers and \`formatEventDate\` eagerly and \`claimIdentity\`, \`unlinkIdentity\` and \`eventDayWindow\` from a lazy route loads \`identityLink.js\` and \`eventDayWindow.js\` only in the lazy chunk (shared#219).\n` +
  `- Shore and Valet \`forms\` fixtures include StageFormRenderer/WizardShell and MUI, but no API or identity client.\n` +
  `- Valet's \`api\` + \`domain\` fixture includes admin client code but excludes forms, generic UI, browser adapters, React, and MUI.\n` +
  `- \`boracaya-shared/node\` imports in Node without DOM, identity, React, or MUI modules.\n` +
  `- \`boracaya-shared/switchboard\` (the consoles' design tokens) retains only its entry and the token module under both conditions: no endpoint, identity, DOM, React, or MUI code.\n` +
  `- Every supported subpath and compatibility alias resolves at runtime through ESM and CommonJS, has an exact legacy-Node \`typesVersions\` mapping where type-bearing, and is present in the npm pack manifest.\n` +
  `- \`check-packed-consumer-build.mjs\` goes one step further (cdk#1583 step 3): it packs a real tarball, extracts it under a throwaway \`node_modules\`, and rebuilds every fixture with esbuild's own resolver walking the installed \`exports\` map. That catches a module reachable in the working tree but absent from the package — a transitive file dropped from \`files\` passes the manifest audit above and fails there. Each build asserts WHICH dist tree it resolved into, and a generated \`require()\` probe covers the CommonJS branch, because an ESM entry takes the \`import\` condition whatever a \`conditions\` array says.\n`;

if (process.argv.includes('--write')) {
  await writeFile(reportPath, report);
} else {
  assert.equal(await readFile(reportPath, 'utf8'), report, 'tree-shaking report is stale; run npm run build');
}

console.log(`exports: legacy ${legacy.gzipBytes} B gzip -> ESM bootstrap ${bootstrap.esm.gzipBytes} B (${reduction}% smaller)`);
