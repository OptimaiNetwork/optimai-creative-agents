# What we built in 2026

The SDK's first public source release was on 2026-10-08. By 0.7.0, on 2026-12-28, it had grown from 34 templates and 10 package entry points to 42 and 60. This page sums up those twelve weeks. The [changelog](../CHANGELOG.md) has every change.

## The releases

| Release | Date | Templates | Contract | Entry points | What it was about |
| --- | --- | ---: | --- | ---: | --- |
| 0.1.0 | 2026-10-08 | 34 | – | 10 | Recipes, canvas and vision agents, local writing, the MCP adapter |
| 0.2.0 | 2026-10-09 | 34 | 1.0 | 10 | Versioned workspaces a host can dispatch safely |
| 0.3.0 | 2026-10-13 | 36 | 1.1 | 17 | 3D scenes, camera effects and face-driven avatars |
| 0.4.0 | 2026-10-14 | 38 | 1.2 | 19 | Sound Canvas and Frame Sculpture |
| 0.5.0 | 2026-10-24 | 38 | 1.2 | 24 | Subject-aware crops, readable titles, beat tracking, local checks |
| 0.6.0 | 2026-12-12 | 40 | 1.4 | 53 | WebGPU looks, depth, splats, on-device search, video export ([what's new](./whats-new-0.6.md)) |
| 0.7.0 | 2026-12-28 | 42 | 1.6 | 60 | Vertical video, loops, lyrics, batches, colour-vision checks ([what's new](./whats-new-0.7.md)) |

Entry points are the `exports` in `package.json`, including the package root and two JSON Schemas.

## What a creator can do now

- **Finish a picture.** Grade it, use a film look or your own `.cube` LUT, print it as riso or halftone, glitch it, or pull its palette into CSS and design apps.
- **Set a title that reads.** The SDK balances the lines, finds a calm spot, keeps the ink readable and can stay clear of a social app's buttons.
- **Make a video on the device.** Turn a song into a visualizer with timed lyrics, a clip into a vertical video or a seamless loop, two shots into a transition, or a photo into a move through its own depth. Exports are MP4 or WebM.
- **Work in 3D and on camera.** Light a scene, orbit a Gaussian splat capture, or drive an original avatar with your face.
- **Find and select.** Search your own pictures by look, name or meaning, and tap a thing in a photo to get its outline.
- **Come back to a result.** Every run has a record. Remix it, compare two, share the settings as a link, or apply them to a folder of pictures.

## What a builder can do now

- **Start small.** One command writes a starter app, and the [cookbook](./cookbook.md) has eight recipes the tests run.
- **Draw the interface from data.** Settings forms, input limits, progress words, capability checks and card previews all come from the SDK.
- **Work with an AI assistant.** The [MCP adapter](./mcp.md) returns typed results and a link to open the look. [`llms-full.txt`](../llms-full.txt) puts every declaration and most guides in one file.
- **Include more people.** Reduced motion, a flash limit, alt text and colour-vision checks are ready to use.

## What stayed the same

- Version 1 recipes from the first release still load. New settings are optional.
- The package has no runtime dependencies. Models and larger libraries are optional, pinned and chosen by the host.
- The creative engines run on the creator's device. Cloud generation, accounts and billing belong to the host.

## What is still missing

- The package is not on npm. Use a checkout.
- Most real-browser checks ran in Chrome on a Mac. Safari, Firefox and phones need more testing. The [browser check page](../examples/check/README.md) makes a report you can paste into an issue.
- Live splats have a drawing budget, so a large capture is reduced before it is shown.
- Perfect Loop is silent.
- Lyrics need a timed file. The SDK does not find words in a song by itself.

To help with any of these, start with [Contributing](../CONTRIBUTING.md).
