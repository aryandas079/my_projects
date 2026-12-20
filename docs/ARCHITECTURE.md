# Architecture

Astro produces two static pages. TypeScript runs the interactive parts in the browser. Tailwind and the rules in `src/styles/` style both views.

## Rendering

| Source | Responsibility |
| --- | --- |
| `src/pages/index.astro` | Home scene, view tabs and scroll runway |
| `src/components/LaunchPad2D.astro`, `Terrain.astro`, `Moon.astro`, `NightSky.astro` | Illustrated SVG layers |
| `src/scripts/cursorScene.ts` | Scroll smoothing, camera, cursor docking, focus transition and render loop |
| `src/scripts/fireSystem.ts`, `cosmicPortals.ts`, `bigBangUniverse.ts` | Exhaust, portal effects and the Three.js universe |
| `src/scripts/galaxyController.ts`, `projectViewController.ts` | Planet selection and project deck navigation |
| `src/scripts/projectDetails.ts` | Shared details, repository statistics and action links |
| `src/pages/project.astro`, `src/scripts/projectPage.ts` | Detail page selected by the `repo` query parameter |
| `src/scripts/spaceAudio.ts`, `src/components/SoundToggle.astro` | Web Audio synthesis, mute control and session preference |

## Project data

The build plugin in `astro.config.mjs` produces `repo-meta.json` and `og-map.json` for the static host. The development server also handles preview lookups. The browser loads the public repository list through `src/scripts/githubProjects.ts`, filters featured repositories and caches results in local storage. The owner and topic constants in the plugin and browser module must agree.

The browser requests release data from GitHub's latest-release endpoint. A missing release or unavailable API hides Download. Website depends on the homepage field. GitHub social preview images load remotely. If a preview is missing from the generated map, the browser can request public repository HTML through AllOrigins.

Repository descriptions, topics and README content come from external sources. Keep text rendering and link validation in the rendering layer. Never add credentials to browser requests or generated manifests.
