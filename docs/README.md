# Builder guides

Build a focused creative tool, remix an existing agent, or embed a reviewed runtime in your own application. OptimAI Creative Agents is an MIT-licensed SDK with a public source repository; you can use it without the OptimAI Studio application.

Start with a **recipe** when an existing template already does the job. A recipe is JSON containing a reviewed template ID, approved setting values and a creative brief. It can be validated, shared as a file and imported by a compatible host. A **runtime contribution** adds the implementation for a new operation and needs source review, tests and a host release.

## Choose a starting point

| Goal | Guide | What you will finish with |
| --- | --- | --- |
| Choose a capability | [Agent catalog](./catalog.md) | All 42 templates, their execution paths and actual outputs |
| Create your first recipe | [Quickstart](./quickstart.md) | A validated manga-planning recipe and its prepared prompt, with no model required |
| Copy working code for a common job | [Cookbook](./cookbook.md) | Eight tested recipes: riso poster, beat visualizer, palette CSS, batch ZIP, remix link, reframe, splat still, GPU grade |
| Run a browser tool or add optional local AI | [Runtime guide](./runtimes.md) | The correct API, requirements and output for each runtime |
| Try every canvas and vision agent in a browser | [Agent Playground](../examples/playground/README.md) | Forms built from the catalog, real runs, share links |
| See what each operation costs on a device | [Benchmarks](./benchmarks.md) | A benchmark page and a published ms/op table |
| Check the looks and video exports in a browser | [Browser check](../examples/check/README.md) | A pass/fail table to paste into an issue |
| Start a small app of your own | [Starter kits](./quickstart.md#start-an-app-from-a-starter-kit) | A runnable poster app, music visualizer, camera filter or MCP server in `apps/` |
| Embed recipes in your own application | [Host integration](./host-integration.md) | Validation, reviewed dispatch, selected inputs and portable export |
| Connect an MCP client | [MCP adapter](./mcp.md) | A local stdio server that prepares recipes and can explicitly run local writing |
| Share your work or contribute it upstream | [Release and review](./release-and-feature.md) | Reproducible examples and a reviewable pull request |
| Let an AI coding assistant build a recipe | [Recipe skill](../skills/build-a-recipe/SKILL.md) | An Agent Skill it can load, plus [`llms-full.txt`](../llms-full.txt) with every declaration inlined |
| See what changed, and what is still missing | [What's new in 0.7](./whats-new-0.7.md) and [What we built in 2026](./2026-in-review.md) | The latest subpaths and upgrade notes, and the year's releases on one page |
| Implement a new capability | [Contributing](../CONTRIBUTING.md#new-reviewed-operations) | Source, declarations, contract updates and meaningful tests |

## What runs today

The catalog contains 42 reviewed templates: 12 canvas, 3 browser vision, 5 writing, 8 interactive (3D, camera, music and frames) and 14 guided entries (12 workflows and two sketches). Canvas tools export still-image PNGs. Vision, camera tracking and browser writing use the selected-agent setup policy: supported devices prepare reviewed models automatically; Data Saver and constrained connections offer manual setup; writing can also use an eligible model already installed in a local Ollama service. A guided workflow prepares a brief rather than generating its final media.

The core manifest, canvas and Ollama SDKs use no package dependencies. Browser writing, vision and 3D use pinned optional dependencies installed by the host. The real 3D scene, camera effects, face worker and avatar renderers are public modules shared with Studio. The package has no Studio account system, billing, project database or private asset library.

Clone [OptimaiNetwork/optimai-creative-agents](https://github.com/OptimaiNetwork/optimai-creative-agents) and follow the quickstart with Node.js 20 or newer. The source is public; `private: true` in `package.json` currently prevents npm publication. Use the checkout directly or install it from a local path as described in the [main README](../README.md).

## Share locally, contribute publicly

Recipe files and public source contributions are available now. A compatible host, including OptimAI Studio's **Saved** library, can import and export recipe JSON. Studio saves that library in the browser and account scope; export your recipes before moving devices or clearing browser storage.

A public community catalog submission service and applications for featured placement have not launched. Opening a pull request proposes a source change; importing a file saves a local recipe. Neither action creates a catalog listing or guarantees featuring. The [release guide](./release-and-feature.md) explains those boundaries and the material to prepare for review.

## Reuse an interactive engine

The [interactive host example](../examples/interactive/README.md) runs procedural 3D scenes, local camera filters and face-driven original avatars from the public engine modules. It serves pinned dependency code and WASM from the host’s own origin. Model setup is separate from camera permission and publishing; the SDK has no account, billing or project service.
