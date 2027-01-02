#!/usr/bin/env node
// Writes examples/check/expected.mjs: what each look must give on the browser check page. Run it only after you change a look on purpose.
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { CHECK_LOOKS, describePixels } from '../examples/check/cases.mjs';

const rows = CHECK_LOOKS.map(({ id, run }) => { const { hash, grid } = describePixels(run()); return `  '${id}': { hash: '${hash}', grid: '${grid}' },`; });
const text = `// Written by scripts/check-expected.mjs; do not edit by hand. \`grid\` is the mean color of an 8×4 grid.\nexport const EXPECTED_LOOKS = Object.freeze({\n${rows.join('\n')}\n});\n`;
await writeFile(fileURLToPath(new URL('../examples/check/expected.mjs', import.meta.url)), text);
process.stdout.write(`Wrote ${rows.length} expected looks.\n`);
