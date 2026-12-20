# Aryan Das · Projects

[Explore the portfolio](https://aryandas079.github.io/Haze_website/) · [Browse projects](https://aryandas079.github.io/Haze_website/#projects) · [Deployment history](https://github.com/aryandas079/Haze_website/actions/workflows/pages.yml)

A portfolio that turns a hand-drawn launchpad into a tour of public GitHub projects. Scroll to launch the cursor, follow it into orbit, then select a planet to inspect its project. Switch to **Project view** for a compact deck of the same repositories.

## Explore

- Select **scroll to launch** to start the ascent. Scroll manually to take control or reverse the trip.
- Use the left and right arrow keys on the view tabs. In the deck, move between projects with the up and down arrows. Select a card to flip it.
- **Open project** shows documentation, language usage and release notes. **Download** opens the latest published GitHub release. **Website** opens the homepage listed by the repository. Both links depend on available data.
- The speaker toggles synthesized sound effects. Audio starts muted. The setting lasts for the browser tab session.
- Without WebGL 2, the illustrated home screen still links to the deck.

## Run locally

Use Node.js 26 and Bun 1.5.0 to match the deployment workflow.

```sh
bun install --frozen-lockfile
bun run dev
```

Open [the local site](http://127.0.0.1:3000/). No API key is needed. GitHub supplies public project data, so a first visit needs network access to populate the deck.

| Command | Purpose |
| --- | --- |
| `bun run lint` | Generate Astro types and run the TypeScript check |
| `bun run build` | Generate the static site in `dist/` |
| `node scripts/check-pages.mjs` | Check the generated routes, asset paths and metadata |
| `bun run preview` | Serve the last build locally |

## Maintain the site

Add the GitHub topic `portfolio-featured` to a public repository owned by `aryandas079` to feature it. Use an additional topic such as `portfolio-01` to set its order. Update the repository description, website and social preview on GitHub to change the card.

- [Architecture and project data](docs/ARCHITECTURE.md)
- [Deployment and recovery](docs/DEPLOYMENT.md)
- [Contributing and testing](CONTRIBUTING.md)
- [Security reporting](SECURITY.md)
- [Change history](CHANGELOG.md)
