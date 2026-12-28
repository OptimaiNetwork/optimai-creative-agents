# What's new in 0.7

SDK 0.7.0 (2026-12-28) follows 0.6.0 of 2026-12-12. It adds two video templates (Vertical Reframe and Perfect Loop, 42 in all) and 7 public subpaths, and moves the workspace contract from 1.4 to 1.6. Portable v1 manifests, saved recipe fields and legacy Tool aliases still load unchanged. Every new setting is optional and has a default.

Each change is described in the [changelog](../CHANGELOG.md#070--2026-12-28), grouped by the same themes as this page.

## The short version

- **Video.** Turn a landscape clip into a vertical one that follows the subject. Find the stretch of a clip that loops without a visible jump. Give any exported video a colour grade, a film LUT or a print look.
- **Music.** Add a song's `.lrc` or `.srt` lyrics to its video, lit up on the beat.
- **Looks and titles.** Print Shop has paper colours, screen angles, dot shapes and riso misregistration. Titles can stay clear of the buttons and captions social apps draw. Camera looks are the same in every browser.
- **Work everyone can see.** Check a picture, a palette or a title as color-blind viewers see it. Give creators one Calm motion switch that stays set.
- **Batches and run history.** Apply one recipe to up to 100 pictures and save them as one ZIP. Keep the run strip across a reload, for songs and clips too.
- **Builders and AI agents.** An AI assistant hands back a link that opens the look it made. The [cookbook](./cookbook.md) has eight short recipes that the tests run.

## New subpaths

`test/docs.test.mjs` checks this list against `package.json` `exports`.

- `@optimai/creative-agents/reframe`: a moving 9:16, 4:5 or 1:1 crop that follows the subject and respects cuts.
- `@optimai/creative-agents/loop`: the best in and out points for a loop, with a crossfade only when the seam needs one.
- `@optimai/creative-agents/lyrics`: strict `.lrc` and `.srt` reading, and words that light on the beat.
- `@optimai/creative-agents/safe-zone`: where social apps draw over a post, and whether a title stays clear.
- `@optimai/creative-agents/color-vision`: colour-vision simulation, and palette and title checks.
- `@optimai/creative-agents/batch`: one recipe over many pictures, with a run record for each.
- `@optimai/creative-agents/zip`: a small store-only ZIP writer that gives the same bytes for the same files.

## Optional peers

No peer was added, and no pinned version changed since 0.6.

## Upgrading from 0.6

- Nothing in a 0.6 recipe needs to change. Hosts that check the workspace contract should accept 1.6, which adds the `reframe` and `loop` frame operations.
- Run hashes include the SDK version, so the same settings and pictures get a new hash in 0.7. A remix link made in 0.6 still opens with its exact settings, but its hash no longer matches the new result.
- `digestInputs` now reads audio and video above 128 KB by their type, size and first and last 64 KB. Pass `bounded: false` to read every byte, as 0.6 did.
- The Film, Neon and Duotone camera looks now colour the camera's own pixels, on a frame of at most 640×360 that is drawn back scaled. They no longer depend on `ctx.filter`.
- MCP tool results have two new fields, `remix` and `batch`. A client that validates against `outputSchema` should read the tool list again.
