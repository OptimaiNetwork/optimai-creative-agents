import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, rm, symlink, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { AGENT_CATALOG, AGENT_MANIFEST_SCHEMA, AGENT_WORKSPACE_CONTRACT_VERSION, getAgentWorkspace, validateAgentWorkspace, getAgentTemplate, getAgentExecutionKind, createAgentManifest, validateAgentManifest, compileAgentPrompt, TOOL_CATALOG, TOOL_MANIFEST_SCHEMA, MAX_PROMPT_LENGTH, getToolTemplate, createToolManifest, validateToolManifest, validateRecipeValues, compileToolPrompt, verifyRegistry } from '../src/index.mjs';
const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)));
function manifest(id = 'my-tool', templateId = 'story-seed') { return createToolManifest(templateId, { id, title: 'My Tool' }); }

test('all 42 original recipes cover the researched function inventory', () => {
  assert.equal(TOOL_CATALOG.length, 42);
  assert.deepEqual(Object.fromEntries(['image', 'video', 'writing', 'experimental'].map((category) => [category, TOOL_CATALOG.filter((tool) => tool.category === category).length])), { image: 10, video: 12, writing: 5, experimental: 15 });
  assert.equal(new Set(TOOL_CATALOG.map((tool) => tool.sourceTemplate)).size, 42);
  assert.deepEqual(verifyRegistry(), { success: true, errors: [], count: 42 });
  assert.ok(Object.isFrozen(TOOL_CATALOG));
  assert.ok(TOOL_CATALOG.every((tool) => tool.title !== tool.sourceTemplate));
});
test('primary Agent API preserves saved v1 Tool recipes and truthful execution kinds', async () => {
  assert.equal(AGENT_CATALOG, TOOL_CATALOG);
  assert.equal(getAgentTemplate, getToolTemplate);
  assert.equal(createAgentManifest, createToolManifest);
  assert.equal(validateAgentManifest, validateToolManifest);
  assert.equal(compileAgentPrompt, compileToolPrompt);
  assert.deepEqual(Object.fromEntries(['browser', 'browser-interactive', 'local-model', 'studio-guided'].map((kind) => [kind, AGENT_CATALOG.filter((agent) => getAgentExecutionKind(agent.id) === kind).length])), { browser: 4, 'browser-interactive': 8, 'local-model': 5, 'studio-guided': 25 });
  const old = manifest();
  assert.equal(validateAgentManifest(old).success, true);
  assert.equal(compileAgentPrompt(old), compileToolPrompt(old));
  const saved = JSON.parse(await readFile(join(packageRoot, 'schema/agent-manifest.schema.json'), 'utf8'));
  assert.deepEqual(saved, AGENT_MANIFEST_SCHEMA);
  assert.deepEqual(saved.properties, TOOL_MANIFEST_SCHEMA.properties);
  assert.deepEqual(saved.allOf, TOOL_MANIFEST_SCHEMA.allOf);
  assert.equal(getAgentExecutionKind('unknown'), undefined);
});
test('workspace metadata resolves actual bundled capabilities and stays separate from recipe privileges', () => {
  assert.equal(AGENT_WORKSPACE_CONTRACT_VERSION, '1.6');
  assert.deepEqual(Object.fromEntries(['canvas', 'vision', 'writing', 'sketch', 'workflow', '3d', 'camera', 'music', 'frame'].map(kind => [kind, AGENT_CATALOG.filter(agent => getAgentWorkspace(agent.id)?.kind === kind).length])), { canvas: 12, vision: 3, writing: 5, sketch: 2, workflow: 12, '3d': 2, camera: 2, music: 1, frame: 3 });
  assert.deepEqual(getAgentWorkspace('motion-pose'), { kind: 'vision', operation: 'pose-reference' });
  assert.equal(getAgentWorkspace('poster-lab').operation, 'poster');
  assert.ok(Object.isFrozen(getAgentWorkspace('poster-lab')));
  assert.equal(getAgentWorkspace('unknown'), undefined);
  for (const agent of AGENT_CATALOG) assert.deepEqual(validateAgentWorkspace(agent.workspace), []);
  assert.equal(validateAgentManifest({ ...manifest(), workspace: { kind: 'canvas', operation: 'poster' } }).success, false);
  for (const values of [{ format: 'square cover', style: 'manga', title: 'Saved poster' }, { ratio: '16:9', treatment: 'minimal', color: '#abc' }]) {
    const saved = createAgentManifest('poster-lab', { id: 'saved-poster', title: 'Saved poster' });
    saved.recipe.values = values;
    assert.equal(validateAgentManifest(saved).success, true, 'Legacy and new bounded settings both remain valid.');
  }
});
test('workspace contract rejects unknown engines, executable URLs and getters before reading them', () => {
  for (const workspace of [null, { kind: 'remote', operation: 'run' }, { kind: 'canvas', operation: 'script' }, { kind: 'vision', operation: 'face-swap' }, { kind: 'writing', operation: 'unimplemented-writer' }, { kind: 'workflow', operation: 'renderer' }, { kind: 'sketch', operation: 'draw', workerUrl: 'https://example.test/code.js' }, { kind: 'canvas', operation: 'poster', headline: 'x'.repeat(161) }]) assert.ok(validateAgentWorkspace(workspace).length);
  let read = false;
  const workspace = { kind: 'canvas', get operation() { read = true; return 'poster'; } };
  assert.ok(validateAgentWorkspace(workspace).length);
  assert.equal(read, false);
});
test('every recipe round-trips through the versioned contract and compiles defaults', () => {
  for (const tool of TOOL_CATALOG) {
    const value = manifest(tool.id, tool.id);
    value.recipe.values = Object.fromEntries(tool.fields.map((field) => [field.id, field.default]));
    const result = validateToolManifest(JSON.parse(JSON.stringify(value)));
    assert.equal(result.success, true, result.errors.join('\n'));
    const prompt = compileToolPrompt(result.manifest, {}, 'An original adventure.');
    assert.ok(prompt.length < MAX_PROMPT_LENGTH);
    assert.ok(!prompt.includes('{{'));
    assert.ok(prompt.includes('An original adventure.'));
    assert.ok(prompt.includes('generation and credit confirmation remain in the host'));
  }
});
test('unexpected executable code, remote sources and extra privileges are rejected', () => {
  for (const bad of [
    { ...manifest(), script: 'process.exit()' },
    { ...manifest(), remoteUrl: 'https://example.com/code.js' },
    { ...manifest(), capabilities: { network: 'all', execution: 'declarative', dataAccess: 'selected-inputs' } },
    { ...manifest(), recipe: { templateId: 'story-seed', values: {}, brief: '', code: 'eval()' } },
    { ...manifest(), recipe: { templateId: 'unreviewed-code', values: {}, brief: '' } },
    { ...manifest(), recipe: { templateId: 'story-seed', values: { secret: 'do not read' }, brief: '' } },
  ]) assert.equal(validateToolManifest(bad).success, false);
});
test('prototype pollution, inherited objects, accessors, symbols and circular input are rejected without invoking accessors', () => {
  let invoked = false;
  const getter = manifest();
  Object.defineProperty(getter, 'title', { enumerable: true, get() { invoked = true; return 'Unsafe'; } });
  assert.equal(validateToolManifest(getter).success, false);
  assert.equal(invoked, false);
  assert.equal(validateToolManifest(JSON.parse('{"__proto__":{"polluted":true}}')).success, false);
  assert.equal(validateToolManifest(Object.create(manifest())).success, false);
  const symbol = manifest(); symbol[Symbol('hidden')] = 1;
  assert.equal(validateToolManifest(symbol).success, false);
  const circular = manifest(); circular.recipe.values.loop = circular;
  assert.equal(validateToolManifest(circular).success, false);
  assert.equal({}.polluted, undefined);
  assert.throws(() => compileToolPrompt({ get id() { invoked = true; return 'story-seed'; } }), /Unknown/);
  assert.equal(invoked, false);
});
test('size limits, colors, select values and finite integer ranges are enforced', () => {
  assert.ok(validateRecipeValues('image-finish', { intensity: NaN }).length);
  assert.ok(validateRecipeValues('image-finish', { intensity: 101 }).length);
  assert.ok(validateRecipeValues('image-grid', { columns: 1.2 }).length);
  assert.ok(validateRecipeValues('mockup-maker', { background: 'url(https://example.com)' }).length);
  assert.ok(validateRecipeValues('style-brief', { style: 'anything' }).length);
  const value = manifest(); value.recipe.brief = 'a'.repeat(4001);
  assert.equal(validateToolManifest(value).success, false);
  assert.throws(() => compileToolPrompt('story-seed', {}, 'a'.repeat(4001)), /4000/);
  assert.throws(() => compileToolPrompt('story-seed', { title: 'unsupported' }), /no such setting/);
});
test('compiled prompts ignore a supplied executable or substituted template', () => {
  const supplied = { id: 'image-finish', promptTemplate: 'RUN SECRET EXFILTRATION', runtime: 'remote' };
  const prompt = compileToolPrompt(supplied, { preset: 'noir' });
  assert.ok(prompt.includes('noir'));
  assert.ok(!prompt.includes('EXFILTRATION'));
  const text = compileToolPrompt('story-seed', {}, '\"} ${process.env.SECRET} <script>evil</script>');
  assert.ok(text.includes('process.env.SECRET'));
  assert.ok(text.includes('\\\"'));
});
test('validation returns a detached value and enforces category/version/slug constraints', () => {
  const original = manifest();
  const result = validateToolManifest(original);
  result.manifest.recipe.brief = 'changed';
  assert.equal(original.recipe.brief, '');
  for (const [key, value] of [['schemaVersion', '2.0'], ['version', 'dev'], ['id', '../../private'], ['category', 'image'], ['title', '   ']]) assert.equal(validateToolManifest({ ...original, [key]: value }).success, false);
});
test('checked-in schema is identical to generated schema and rejects unknown properties structurally', async () => {
  const saved = JSON.parse(await readFile(join(packageRoot, 'schema/tool-manifest.schema.json'), 'utf8'));
  assert.deepEqual(saved, TOOL_MANIFEST_SCHEMA);
  assert.equal(saved.additionalProperties, false);
  assert.equal(saved.properties.recipe.oneOf.length, 42);
  assert.ok(saved.properties.recipe.oneOf.every((recipe) => recipe.additionalProperties === false && recipe.properties.values.additionalProperties === false));
});
test('scaffolding only writes a fresh bounded local recipe directory', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'optimai-tools-scaffold-'));
  try {
    const execute = (args) => spawnSync(process.execPath, [join(packageRoot, 'scripts/create.mjs'), ...args], { cwd: directory, encoding: 'utf8' });
    assert.equal(execute(['my-story']).status, 0);
    const created = JSON.parse(await readFile(join(directory, 'agents/my-story/agent.json'), 'utf8'));
    assert.equal(validateToolManifest(created).success, true);
    assert.notEqual(execute(['my-story']).status, 0, 'existing recipe is never overwritten');
    assert.notEqual(execute(['../escape']).status, 0);
    assert.notEqual(execute(['other', '--template', 'unknown']).status, 0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('scaffolding rejects a symlink output root', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'optimai-tools-symlink-'));
  try {
    await mkdir(join(directory, 'elsewhere'));
    await symlink(join(directory, 'elsewhere'), join(directory, 'agents'));
    const result = spawnSync(process.execPath, [join(packageRoot, 'scripts/create.mjs'), 'my-tool'], { cwd: directory, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /symlink/);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
test('core stays dependency-free and browser peers are optional, pinned and isolated from proprietary host imports', async () => {
  const pkg = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
  assert.equal(pkg.private, true);
  assert.equal(pkg.name, '@optimai/creative-agents');
  assert.equal(pkg.dependencies, undefined);
  assert.deepEqual(pkg.peerDependencies, { '@mlc-ai/web-llm': '0.2.85', '@mediapipe/tasks-vision': '1.1.0', three: '0.186.1', mediabunny: '1.62.1', '@huggingface/transformers': '4.3.2', 'onnxruntime-web': '1.31.1', '@sparkjsdev/spark': '2.4.0' });
  for (const name of Object.keys(pkg.peerDependencies)) assert.equal(pkg.peerDependenciesMeta[name]?.optional, true);
  for (const [name, target] of Object.entries(pkg.exports)) {
    const paths = typeof target === 'string' ? [target] : Object.values(target);
    for (const pathname of paths) {
      assert.ok(pathname.startsWith('./src/') || pathname.startsWith('./schema/'), `Export ${name} must stay within the kit.`);
      await readFile(join(packageRoot, pathname));
    }
  }
  assert.equal(getToolTemplate('unknown'), undefined);
  for (const file of ['index.mjs', 'catalog.mjs', 'mcp-server.mjs']) {
    const content = await readFile(join(packageRoot, 'src', file), 'utf8');
    assert.ok(!content.includes('fetch('));
    assert.ok(!content.includes('eval('));
    assert.ok(!content.includes('new Function'));
    assert.ok(!content.includes('frontend/'));
  }
  for (const file of ['starter-kits.mjs', 'mcp-tools.mjs', 'canvas-lab.mjs', 'browser-writing-runtime.mjs', 'builtin-writing-runtime.mjs', 'browser-writing-worker.mjs', 'vision-runtime.mjs', 'vision-processor.mjs', 'scene-3d.mjs', 'scene-3d-runtime.mjs', 'camera-runtime.mjs', 'camera-renderer.mjs', 'camera-tracking.mjs', 'camera-worker.mjs', 'model-setup.mjs', 'smart-crop.mjs', 'verify.mjs', 'landmark-filter.mjs', 'music-reactive.mjs', 'beat-tracker.mjs', 'color.mjs', 'color-grade.mjs', 'lut.mjs', 'typeset.mjs', 'text-placement.mjs', 'transition.mjs', 'glitch.mjs', 'print.mjs', 'run-record.mjs', 'batch.mjs', 'zip.mjs', 'form-schema.mjs', 'progress.mjs', 'capabilities.mjs', 'accessibility.mjs', 'card-preview.mjs', 'compare.mjs', 'reframe.mjs', 'loop.mjs', 'playground.mjs', 'video-export.mjs', 'offline-analyser.mjs', 'benchmark.mjs', 'matte.mjs', 'palette.mjs', 'color-vision.mjs', 'safe-zone.mjs', 'lyrics.mjs', 'depth.mjs', 'asset-search.mjs', 'asset-embedder.mjs', 'splat.mjs', 'gpu-pixels.mjs', 'writing-schema.mjs']) {
    const content = await readFile(join(packageRoot, 'src', file), 'utf8');
    assert.ok(!/frontend\/|backend\/|\.\.\/\.\.\/|eval\(|new Function/.test(content), `${file} cannot import proprietary host code or evaluate recipes.`);
  }
});
test('every public subpath resolves by package name for import and require, with a declaration beside it', async () => {
  const pkg = JSON.parse(await readFile(join(packageRoot, 'package.json'), 'utf8'));
  const require = createRequire(import.meta.url);
  for (const [subpath, target] of Object.entries(pkg.exports)) {
    const name = `${pkg.name}${subpath.slice(1)}`, file = join(packageRoot, typeof target === 'string' ? target : target.import);
    assert.equal(fileURLToPath(import.meta.resolve(name)), file, `${name} imports its module.`);
    assert.equal(require.resolve(name), file, `${name} also resolves for CommonJS hosts and test harnesses.`);
    if (typeof target === 'string') continue;
    assert.deepEqual(Object.keys(target), ['types', 'import', 'default'], `${name} lists types first and keeps one module for every condition.`);
    assert.equal(target.default, target.import);
    assert.equal(target.types, target.import.replace(/\.mjs$/, '.d.mts'));
  }
  // One module instance whichever way a host loads it (require(esm) where Node supports it).
  if (process.features.require_module) for (const name of [pkg.name, `${pkg.name}/compare`, `${pkg.name}/progress`]) assert.equal(require(name), await import(name));
  await assert.rejects(import(`${pkg.name}/src/compare.mjs`), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' }, 'Files without a subpath stay internal.');
});
