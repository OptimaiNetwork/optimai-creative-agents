# What's new in 0.6

SDK 0.6.0 (2026-12-12) is the first release since 0.5.0 on 2026-10-24. It adds two canvas templates (Palette Pull and Print Shop, 40 in all) and 29 public subpaths, and moves the workspace contract from 1.2 to 1.4. Portable v1 manifests, saved recipe fields and legacy Tool aliases still load unchanged. Every new setting is optional and has a default.

Each change is described in the [changelog](../CHANGELOG.md#060--2026-12-12), grouped by the same themes as this page.

## The short version

- **On the graphics card.** Colour grades, 3D LUTs, print looks and live camera or video frames run as WebGPU passes. The CPU gives matching results when WebGPU is missing.
- **Depth, splats and 3D.** Move through a still photo's own depth. Open a Gaussian splat capture as a CPU still or a live orbit.
- **Find and select on the device.** Search your own pictures by look, by name or by meaning. Tap a thing in a photo to get its outline.
- **Video export.** Export any canvas, a Sound Canvas song, a Frame Sculpture turntable or a transition to MP4 or WebM, frame by frame. A browser that cannot encode gets a recording instead, and the result says so.
- **Writing.** The five writing agents also run on the model built into the browser. Ollama and the in-browser model decode against each output contract's schema.
- **Music.** Beat tracking stays at full tempo up to 180 BPM, and the analyser is sampled on every animation frame.
- **Looks and titles.** Pixel colour grades, film LUTs, seeded glitches, real transitions, riso and halftone print, palettes, balanced titles and calm title placement give the same result in every browser.
- **Builders and AI agents.** Every result has a run record, every look can be shared as a remix link, and settings forms build themselves. The release adds one progress shape, a capability probe, a benchmark, starter kits, a playground, typed MCP results and [`llms-full.txt`](../llms-full.txt).

## New subpaths

`test/docs.test.mjs` checks this list against `package.json` `exports`.

- `@optimai/creative-agents/gpu-pixels`: grade, LUT, print and live frames on WebGPU, with a CPU fallback.
- `@optimai/creative-agents/splat`: read, budget, write and draw `.ply` and `.splat` Gaussian splats.
- `@optimai/creative-agents/depth`: depth maps from a pinned, verified model, and the parallax renderer.
- `@optimai/creative-agents/asset-search`: find your own pictures by colour, tone, shape and name.
- `@optimai/creative-agents/asset-embedder`: SigLIP image and text embeddings for search by meaning.
- `@optimai/creative-agents/matte`: edge-aware mask refinement and colour decontamination.
- `@optimai/creative-agents/video-export`: WebCodecs MP4/WebM export, with a recorder fallback.
- `@optimai/creative-agents/offline-analyser`: the music analyser over decoded audio, for exports.
- `@optimai/creative-agents/builtin-writing-runtime`: writing on the browser's own language model.
- `@optimai/creative-agents/writing-schema`: decoder-facing JSON Schemas for each writing contract.
- `@optimai/creative-agents/color-grade`: OKLab pixel grades and presets.
- `@optimai/creative-agents/lut`: strict `.cube` parsing and 3D LUTs, plus three film looks.
- `@optimai/creative-agents/print`: riso duotone, halftone and dither looks.
- `@optimai/creative-agents/glitch`: seeded glitches you can reproduce.
- `@optimai/creative-agents/transition`: wipe, iris, light-key, push and dissolve frames.
- `@optimai/creative-agents/palette`: named palettes and CSS, JSON, ASE and GPL exports.
- `@optimai/creative-agents/typeset`: balanced line breaks and title fitting.
- `@optimai/creative-agents/text-placement`: title placement in the calmest part of a picture.
- `@optimai/creative-agents/run-record`: run hashes, history and remix links.
- `@optimai/creative-agents/form-schema`: a JSON Schema 2020-12 settings form per template.
- `@optimai/creative-agents/progress`: one progress event shape and its status words.
- `@optimai/creative-agents/capabilities`: what this browser and device can run.
- `@optimai/creative-agents/accessibility`: reduced motion, flash limits and alt text.
- `@optimai/creative-agents/card-preview`: small looping gallery previews for every agent.
- `@optimai/creative-agents/compare`: how two results differ, plus a before/after split.
- `@optimai/creative-agents/benchmark`: time the SDK's operations on any device.
- `@optimai/creative-agents/playground`: form values and share links for the Agent Playground.
- `@optimai/creative-agents/starter-kits`: the `npm run create -- --kit` app templates.
- `@optimai/creative-agents/mcp-tools`: MCP tool definitions with output schemas.

## New optional peers

These peers are pinned exactly, and the SDK never installs them. Each module that uses one takes it from the host or loads it only when asked.

- `onnxruntime-web@1.31.1` (MIT) runs depth and search by meaning.
- `@huggingface/transformers@4.3.2` (Apache-2.0) is the other route for depth.
- `mediabunny@1.62.1` (**MPL-2.0**, not MIT) writes MP4 and WebM files. The host passes the module in.
- `@sparkjsdev/spark@2.4.0` (MIT) draws live splats.

## Upgrading from 0.5

- Nothing in a 0.5 recipe needs to change. Hosts that pin the workspace contract should accept 1.4. The descriptors gained engine fields, and none were removed.
- Image Finish, Poster Lab, Letter Pose, Title Frame, Glitch Cut and Transition Lab now draw differently, on purpose: their pixels are graded in OKLab, titles are balanced and placed calmly, glitches are seeded and transitions are real. To get the same output again, keep the run record or the remix link.
- Model weights stay opt-in. Depth, search by meaning and tap-to-select download only when a host asks. The SDK checks each file's size and SHA-256 against a pinned list.
