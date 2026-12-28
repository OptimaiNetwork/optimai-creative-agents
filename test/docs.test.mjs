import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { AGENT_CATALOG, AGENT_WORKSPACE_CONTRACT_VERSION } from '../src/index.mjs';

// Living documents must describe the catalog that actually ships. Dated
// release notes are history and are intentionally not checked here.
const root = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, root), 'utf8');
const kinds = agent => agent.workspace.kind;
const count = (...names) => AGENT_CATALOG.filter(agent => names.includes(kinds(agent))).length;
const groups = { canvas: count('canvas'), vision: count('vision'), writing: count('writing'), interactive: count('3d', 'camera', 'music', 'frame'), guided: count('workflow', 'sketch') };

test('the five capability groups cover every catalog template exactly once', () => {
  assert.equal(Object.values(groups).reduce((sum, value) => sum + value, 0), AGENT_CATALOG.length);
});

test('living docs state the shipped template count, version and capability groups', async () => {
  const pkg = JSON.parse(await read('package.json'));
  // Whole-catalog phrasing only; section counts such as "These 14 templates" are checked below.
  const pattern = /(?:\b[Aa]ll |Validated |has \*\*|contains \*\*|contains )(\d+) (?:reviewed )?(?:agent )?(?:templates|template names|recipes|IDs)\b/g;
  for (const path of ['README.md', 'docs/README.md', 'docs/catalog.md', 'docs/quickstart.md', 'docs/mcp.md']) {
    const text = await read(path);
    const stated = [...text.matchAll(pattern)].map(match => Number(match[1]));
    assert.ok(stated.length, `${path} states the catalog size.`);
    for (const value of stated) assert.equal(value, AGENT_CATALOG.length, `${path} says ${value} templates; the catalog has ${AGENT_CATALOG.length}.`);
  }
  const readme = await read('README.md');
  assert.match(readme, new RegExp(`Version \`${pkg.version.replaceAll('.', '\\.')}\``), 'README names the package version.');
  const table = Object.fromEntries([...readme.matchAll(/^\| (Canvas processing|Browser vision|Local writing|Interactive[^|]*|Guided Studio workflows) \| (\d+) \|/gm)].map(match => [match[1].split(' ')[0], Number(match[2])]));
  assert.deepEqual(table, { Canvas: groups.canvas, Browser: groups.vision, Local: groups.writing, Interactive: groups.interactive, Guided: groups.guided });
  assert.match(await read('docs/catalog.md'), new RegExp(`${groups.canvas} canvas, ${groups.vision} browser vision, ${groups.writing} writing, ${groups.interactive} interactive and ${groups.guided} guided`));
  for (const agent of AGENT_CATALOG) assert.ok((await read('docs/catalog.md')).includes(`\`${agent.id}\``), `docs/catalog.md lists ${agent.id}.`);
  assert.ok((await read('docs/release-and-feature.md')).includes(`## SDK ${pkg.version}`), 'Release notes describe the current version.');
  assert.ok((await read('docs/MUSIC-MOTION.md')).includes(`contract ${AGENT_WORKSPACE_CONTRACT_VERSION}`));
});

test('the changelog has an Unreleased section and a section for the current version', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const changelog = await read('CHANGELOG.md');
  assert.match(changelog, /^## Unreleased$/m);
  assert.match(changelog, new RegExp(`^## ${pkg.version.replaceAll('.', '\\.')} — \\d{4}-\\d{2}-\\d{2}$`, 'm'));
});

// Subpaths that shipped in 0.5.0; every later one is listed on a "What's new" page or announced in Unreleased.
const SUBPATHS_0_5 = ['.', './browser-runtime', './canvas-lab', './agent-runtime', './browser-writing-runtime', './browser-writing-worker', './vision-runtime', './vision-processor', './schema', './legacy-tool-schema', './scene-3d', './scene-3d-runtime', './camera-runtime', './camera-tracking', './camera-renderer', './camera-worker', './model-setup', './music-reactive', './beat-tracker', './frame-sculpture', './landmark-filter', './smart-crop', './color', './verify'];

test('every subpath added since 0.5 is on exactly one What’s new page, or announced under Unreleased', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const { readdir } = await import('node:fs/promises');
  const pages = (await readdir(new URL('docs/', root))).filter(name => /^whats-new-\d+\.\d+\.md$/.test(name)).sort();
  assert.ok(pages.includes('whats-new-0.6.md'));
  const listed = new Map();
  for (const page of pages) {
    const text = await read(`docs/${page}`), version = /^whats-new-(\d+\.\d+)\.md$/.exec(page)[1];
    assert.match(text, new RegExp(`^# What's new in ${version.replace('.', '\\.')}$`, 'm'));
    assert.match(await read('CHANGELOG.md'), new RegExp(`^## ${version.replace('.', '\\.')}\\.0 — `, 'm'), `${page} describes a cut release.`);
    for (const [, name] of text.matchAll(/^- `@optimai\/creative-agents\/([\w-]+)`: \S/gm)) {
      assert.ok(!listed.has(name), `./${name} is listed on ${listed.get(name)} and ${page}.`);
      assert.ok(pkg.exports[`./${name}`], `${page} lists ./${name}, which package.json does not export.`);
      assert.ok(!SUBPATHS_0_5.includes(`./${name}`), `./${name} already shipped in 0.5.0.`);
      listed.set(name, page);
    }
  }
  const unreleased = /^## Unreleased[ \t]*\n([\s\S]*?)^## /m.exec(await read('CHANGELOG.md'))[1];
  for (const subpath of Object.keys(pkg.exports)) {
    if (SUBPATHS_0_5.includes(subpath) || listed.has(subpath.slice(2))) continue;
    assert.ok(unreleased.includes(`creative-agents/${subpath.slice(2)}\``), `${subpath} is new: announce it under Unreleased, then list it on the next What's new page.`);
  }
  const page = await read('docs/whats-new-0.6.md');
  assert.equal([...listed.values()].filter(name => name === 'whats-new-0.6.md').length, 29, 'SDK 0.6.0 added 29 subpaths.');
  const announced = (await Promise.all(pages.map(name => read(`docs/${name}`)))).join('\n') + unreleased;
  for (const [peer, version] of Object.entries(pkg.peerDependencies)) if (!['@mlc-ai/web-llm', '@mediapipe/tasks-vision', 'three'].includes(peer)) assert.ok(announced.includes(`${peer}@${version}`), `${peer}@${version} is a peer added since 0.5: name it on a What's new page or under Unreleased.`);
  assert.ok(page.includes('`onnxruntime-web@1.31.1`') && page.includes('`@sparkjsdev/spark@2.4.0`'));
  assert.equal([...listed.values()].filter(name => name === 'whats-new-0.7.md').length, 7, 'SDK 0.7.0 added 7 subpaths.');
  const guide = await read('docs/release-and-feature.md');
  for (const name of pages) assert.ok(guide.includes(`(./${name})`), `The release guide links ${name}.`);
  assert.ok((await read('README.md')).includes(`docs/${pages.at(-1)}`), 'README links the newest What\u2019s new page.');
});

test('the 2026 page has one row for every 2026 release, in order, with true numbers', async () => {
  const page = await read('docs/2026-in-review.md'), pkg = JSON.parse(await read('package.json'));
  const rows = [...page.matchAll(/^\| (\d+\.\d+\.\d+) \| (\d{4}-\d{2}-\d{2}) \| (\d+) \| (\S+) \| (\d+) \| \S.* \|$/gm)].map(match => match.slice(1));
  const released = [...(await read('CHANGELOG.md')).matchAll(/^## (\d+\.\d+\.\d+) \u2014 (2026-\d{2}-\d{2})$/gm)].map(match => match.slice(1)).reverse();
  assert.deepEqual(rows.map(row => row.slice(0, 2)), released);
  // Each release summary states the same template count and contract.
  const guide = await read('docs/release-and-feature.md');
  for (const [version, date, templates, contract] of rows) {
    const summary = new RegExp(`^## SDK ${version.replaceAll('.', '\\.')}\\n\\nReleased ${date} with workspace contract ([\\d.]+)\\. The catalog has (\\d+) templates`, 'm').exec(guide);
    if (summary) assert.deepEqual([summary[2], summary[1]], [templates, contract], version);
  }
  const [version, date, templates, contract, entries] = rows.at(-1), [first] = rows;
  if (pkg.version === version) assert.deepEqual([Number(templates), contract, Number(entries)], [AGENT_CATALOG.length, AGENT_WORKSPACE_CONTRACT_VERSION, Object.keys(pkg.exports).length]);
  assert.ok(page.includes(`By ${version}, on ${date}, it had grown from ${first[2]} templates and ${first[4]} package entry points to ${templates} and ${entries}.`));
  assert.ok((await read('README.md')).includes('docs/2026-in-review.md') && (await read('docs/README.md')).includes('./2026-in-review.md'));
});
