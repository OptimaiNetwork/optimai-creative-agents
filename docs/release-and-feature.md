# Share, contribute and prepare for review

The SDK source is public at [OptimaiNetwork/optimai-creative-agents](https://github.com/OptimaiNetwork/optimai-creative-agents). You can share recipe files, embed the SDK in an application and propose changes through GitHub pull requests today. A public community catalog submission service, automatic GitHub import and applications for featured placement have not launched.

Source collaboration, local recipe import, catalog acceptance and editorial featuring are separate steps. A useful recipe can run in a compatible host before any public listing exists.

## Package a recipe people can reproduce

Keep the manifest and usage notes together. For the [quickstart recipe](./quickstart.md), a useful contribution looks like:

```text
agents/cloud-companion/
  agent.json
  README.md
  examples/
    input.md
    expected-behavior.md
```

Only `agent.json` is imported as a recipe. The README should explain the input, actual result, selected template, runtime requirements, settings, limitations and how to validate or run it. Example notes give a short reproducible input, expected behavior and any remaining production step. Include example media only when you have redistribution rights; the recipe's MIT license does not relicense those assets.

Keep author/contact details, repository links and review metadata in the README or another document. The strict v1 manifest rejects these extra fields, including a submission status, remote runtime or model endpoint.

From the repository root, run:

```sh
node scripts/verify.mjs agents/cloud-companion/agent.json
npm test
npm run verify
```

Validation checks that your recipe uses a reviewed template and approved settings. Tests check SDK behavior. Neither proves that a model produced a useful creative result on your device. For a writing contribution, include representative output from an eligible model you deliberately installed, along with its name and relevant device details. `npm run smoke -- --model installed-model` exercises all five writing contracts with public example text when your local Ollama service is ready.

## Open a source pull request

Fork the public repository using GitHub, then clone your fork. Replace `YOUR-USERNAME` with the owner of that fork:

```sh
git clone https://github.com/YOUR-USERNAME/optimai-creative-agents.git
cd optimai-creative-agents
git switch -c recipe/cloud-companion
```

Scaffold and edit your recipe following the [quickstart](./quickstart.md), add reproducible notes, and run the checks above. Review the exact files you intend to contribute, then commit and push them to your fork:

```sh
git diff --check
git status --short
git add agents/cloud-companion
git diff --cached

git commit -m "Add Cloud Companion story recipe"
git push -u origin recipe/cloud-companion
```

Open a pull request from your branch to `main` in [OptimaiNetwork/optimai-creative-agents](https://github.com/OptimaiNetwork/optimai-creative-agents). Describe the problem the recipe solves, its actual output, a reproducible example and your validation results. Source implementation changes should also explain behavior, limits and relevant tests. Follow [CONTRIBUTING.md](../CONTRIBUTING.md) and the repository's pull request template.

A recipe PR reuses reviewed code. A new operation needs SDK source, declarations, contract and schema updates, meaningful tests and documentation. Merging source does not automatically deploy it to every host; a host must ship the reviewed version before the capability can execute there.

## Cut a release

Maintainers turn the changelog into a release with one command. It edits local files only: it never commits, tags, publishes or calls the network.

```sh
npm run release:notes -- --dry-run          # preview: next version, highlights, files
npm run release:notes                       # minor when Unreleased has Added/Changed/Removed, else patch
npm run release:notes -- patch --date 2026-10-24
npm run release:notes -- 1.0.0
```

The command moves everything under `## Unreleased` in [CHANGELOG.md](../CHANGELOG.md) into a `## x.y.z — YYYY-MM-DD` section (today's local date by default) and leaves an empty `Unreleased`. In the same step it bumps `package.json` (the MCP adapter's `serverInfo.version` reads it), the README's version line, adds an `## SDK x.y.z` summary below with the bold lead of each changelog bullet, and regenerates [`llms.txt`](../llms.txt). It refuses an empty `Unreleased`, a version that does not move forward, an existing section or an invalid date, and plans every file before writing any.

A minor release that adds subpaths also needs a `docs/whats-new-x.y.md` page listing them, linked from the README and its summary below.

Then review the diff, run `npm test` and `npm run verify`, commit, and tag the commit `vx.y.z` yourself. `test/docs.test.mjs` fails if a living document names another version.

Run `npm run llms` after changing exports, declarations, guides, the recipe skill or the catalog between releases; it writes `llms.txt` (the short map) and `llms-full.txt` (every declaration, the [recipe skill](../skills/build-a-recipe/SKILL.md) and every guide inlined, with headings nested and links rebased to the package root). `node scripts/release-notes.mjs --check` (and the test suite) report either file when it is stale, and a release regenerates both.

## Check the types

```sh
npm install --prefix .cache/typecheck --ignore-scripts --no-save --package-lock=false typescript@5.9.3
npm run typecheck
```

The gate compiles every declaration listed in `package.json` `exports` under `strict`, together with [`test/types/usage.mts`](../test/types/usage.mts), a consumer sample that imports each module by package name. Its `@ts-expect-error` lines are mistakes the declarations must keep rejecting (a recipe granting itself network access, an unguarded unknown template), so a declaration that loosens fails the gate. Optional peers are stubbed in [`test/types/optional-peers.d.ts`](../test/types/optional-peers.d.ts), so nothing else is installed. The compiler is a tool, not a dependency: the script uses `TYPESCRIPT_DIR`, the `.cache/typecheck` folder (gitignored) or an install in a parent folder, and prints the command above when it finds none. CI pins 5.9.3. `test/types.test.mjs` also fails when a module exports a name its declaration does not, and runs the gate whenever a compiler is available.

## SDK 0.7.0

Released 2026-12-28 with workspace contract 1.6. The catalog has 42 templates: 12 canvas, 3 browser vision, 5 writing, 8 interactive and 14 guided entries. Portable v1 manifests and saved recipe fields stay compatible.

- **Video:** Make a vertical video from a landscape clip in the Vertical Reframe workspace; Turn a landscape clip into a vertical one that follows the subject; Make a clip loop forever with Perfect Loop; Give an exported video the finish you see in Camera Effects
- **Music:** Put a song's lyrics in its video, lit up on the beat
- **Looks and titles:** Choose the paper and the screen in Print Shop; Keep titles out from under the app's buttons; Camera looks are the same in every browser
- **Work everyone can see:** See your work the way color-blind viewers do, and catch what they would miss; Give creators one Calm motion switch that stays set
- **Batches and run history:** Apply one recipe to a whole folder of pictures; Keep the run strip when the page reloads; Keep a run history for songs and clips, and keep it across a reload
- **Builders and AI agents:** An AI assistant can hand you a link to the look it made; Copy working code from a cookbook that can't go stale, and add a look in 30 minutes; Read the whole year on one page

Every change is described in the [changelog](../CHANGELOG.md#070--2026-12-28), and [what's new in 0.7](./whats-new-0.7.md) lists the new subpaths and upgrade notes. [What we built in 2026](./2026-in-review.md) sums up the year.

## SDK 0.6.0

Released 2026-12-12 with workspace contract 1.4. The catalog has 40 templates: 12 canvas, 3 browser vision, 5 writing, 6 interactive and 14 guided entries. Portable v1 manifests and saved recipe fields stay compatible.

- **On the graphics card:** Grade and LUT on the graphics card; Print looks on the graphics card; Live camera and video frames on the graphics card
- **Depth, splats and 3D:** Orbit a captured scene live, on the graphics card; A splat still with a yaw slider in a few lines; Open a Gaussian splat capture on the device; Move through a still photo's own depth, on the device
- **Find and select on the device:** Tap a thing in a photo and get its outline at once; Find a picture by what is in it, on the device; Find a shot among your own images by what it looks like
- **Video export:** Export a Sound Canvas song and a Frame Sculpture turntable as real videos; One export call for every browser, a song you can render frame by frame, and Transition Lab as a video; Export a canvas to MP4 or WebM frame by frame, with an honest fallback
- **Writing:** Write with the AI already in the browser; Writing agents get it right the first time more often
- **Music:** Fast songs pulse at full tempo
- **Looks and titles:** Pull a photo's palette and take it anywhere; Crisper cutout edges without a halo; Print Shop: riso, halftone and dither looks; `@optimai/creative-agents/print`; Glitches you can share and get back exactly; `@optimai/creative-agents/glitch`; Transition Lab draws real transitions; `@optimai/creative-agents/transition`; Image Finish looks the same in every browser; `@optimai/creative-agents/color-grade`; Film looks and your own `.cube` LUTs in Image Finish; `@optimai/creative-agents/lut`; Titles that stay off the subject; `@optimai/creative-agents/text-placement`; Balanced titles; `@optimai/creative-agents/typeset`
- **Builders and AI agents:** Share a look as a link; Measure what the SDK costs on any device; AI coding agents get the whole SDK in one file, a recipe skill and types they can trust; MCP clients get typed results, icons and a recipe file to keep; Start a small app of your own in one command; Try every canvas and vision agent in one page; `@optimai/creative-agents/playground`; Install the SDK from a checkout and import it by name; See exactly what changed between two results; Gallery cards that show what an agent does; Calm variants, a flash meter and alt text for every export; Cards that say what will happen before the click; One progress shape for every engine, with the words to show for it; `@optimai/creative-agents/progress`; Settings forms that build themselves; `@optimai/creative-agents/form-schema`; Every result gets a run record you can return to; `@optimai/creative-agents/run-record`
- **Fixed:** Saving an exported video works in every browser again

Every change is described in the [changelog](../CHANGELOG.md#060--2026-12-12), and [what's new in 0.6](./whats-new-0.6.md) lists the new subpaths, optional peers and upgrade notes.

## SDK 0.5.0

Released 2026-10-24 with workspace contract 1.2. The catalog has 38 templates: 10 canvas, 3 browser vision, 5 writing, 6 interactive and 14 guided entries. Portable v1 manifests and saved recipe fields stay compatible.

- A release in one command
- `llms.txt` for AI coding agents
- Titles that stay readable on any photo
- `@optimai/creative-agents/color`
- One model setup flow with real sizes
- Input policy in the catalog
- Focus-aware cropping for every canvas cover fit
- `@optimai/creative-agents/smart-crop`
- `@optimai/creative-agents/verify`: tier-0 checks
- Steadier, more responsive avatars
- `@optimai/creative-agents/landmark-filter`
- Sound Canvas can pulse on the beat
- `@optimai/creative-agents/beat-tracker`
- Documentation guard

Every change is described in the [changelog](../CHANGELOG.md#050--2026-10-24).

## SDK 0.4.0

Workspace contract 1.2 adds the `music:reactive` (Sound Canvas) and `frame:sculpture` (Frame Sculpture) engines, bringing the catalog to 38 templates: 10 canvas, 3 vision, 5 writing, 6 interactive and 14 guided entries. Both use selected local media, need no model download, and require a host adapter before they can run. See [music and motion](./MUSIC-MOTION.md). Day-to-day changes are listed in the [changelog](../CHANGELOG.md).

## SDK 0.3.0 and Studio promotion

This release extends the public workspace contract to 1.1 for real `3d:scene`, `camera:effects` and `camera:avatar` engines. The catalog has 36 templates: 10 canvas, 3 vision, 5 writing, 4 interactive and 14 guided entries (12 workflows and two sketches). The v1 portable manifest format and legacy Tool aliases stay compatible. Titles, descriptions, workspace headlines, fields and artwork ship from the reviewed package. Canvas composition defaults now honor saved recipe values and normalize legacy aliases; existing v1 fields and Tool aliases remain accepted. MCP preparation includes the workspace descriptor alongside its legacy metadata. Camera rendering, tracker workers, verified model buffers, model-setup policy and 3D rendering belong to the public reusable SDK; private Studio services remain outside it.

The [interactive host example](../examples/interactive/README.md) documents pinned local dependencies, real rendering, cancellation and cleanup. New interactive contributions should include selected-input validation, camera permission behavior, GPU/worker disposal and no unintended network fallback. Tests of a shared engine should exercise its public module, rather than a duplicate private implementation.

A built-in agent must be a reviewed source catalog entry with an implemented or supported operation binding, original artwork, matching declarations and schemas, and meaningful tests. Adding a standalone recipe example does not create a built-in listing.

Studio promotes an exact SDK source revision through its own integration checks before deploying the frontend. Compatible new catalog entries then appear from that bundled catalog. An unsupported engine, model, writing output contract or custom interface needs a host integration change first. Source review, frontend deployment and editorial featuring remain distinct decisions. See [the host release boundary](./host-integration.md#promote-a-source-release-into-studio).

## Share a standalone recipe or application

You can distribute a recipe JSON file or publish your own repository with its documentation. Use a name that identifies your work and explain which reviewed template and SDK revision it uses. Recipients validate the JSON and import it into a compatible host. Studio's **Saved** library remains scoped to the browser and account, so export a copy for transfer or backup.

You can also embed the MIT-licensed SDK in your own application. Keep its license notice with redistributed source. Third-party models, libraries and assets retain their own licenses, and the kit's license does not cover the proprietary OptimAI Studio application. The public SDK repository is the source boundary for this work; no Studio checkout is needed.

The SDK package currently has `private: true` to prevent npm publication. Publishing an application or source fork does not require changing that flag. An official npm package release would be a separate maintainer action.

## Prepare material for a future catalog review

Until an official submission channel launches, keep review evidence with your project:

| Material | What a reviewer should be able to check |
| --- | --- |
| Identity and revision | Stable recipe ID, version, author/contact notes and exact source revision |
| Capability and limits | Selected inputs, actual output, supported runtime and remaining host steps |
| Valid contract | Passing validation, reviewed template and approved values |
| Reproducible examples | Original inputs, expected behavior and distribution rights for included media |
| Quality evidence | Useful results plus relevant invalid-input, failure, cancellation and no-subject cases |
| Source and licenses | Contribution rights, SDK revision and third-party model/dependency notices |
| Host behavior | Clear preview/export, accessible controls, mobile layout and explicit paid production or publishing handoffs |

A future catalog review would need to assess behavior, licenses, source provenance and the selected-input boundary. A repository link, popularity or MCP annotation does not establish execution trust. New operations need a reviewed source release and host integration; recipe-only contributions reuse an installed operation. Automatic execution of arbitrary repository code is outside the v1 manifest contract.

## Understand featuring

Featured placement is an editorial decision beyond validation or catalog acceptance. There is no active application channel, automatic placement, promised response time or selection guarantee in this kit.

Prepare a clear useful outcome, original presentation, honest capability labels and examples another person can reproduce. Make the first run understandable, state model preparation requirements and manual fallbacks, preserve inputs after a failure and support stopping a job. Controls should work by keyboard and on small screens, and the result should be easy to inspect and export.

Contribute through the public source workflow now. Treat any future catalog or featuring process as available only when OptimAI announces its official channel and requirements.
