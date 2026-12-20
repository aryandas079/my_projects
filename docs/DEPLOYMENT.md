# GitHub Pages

[Public site](https://aryandas079.github.io/Haze_website/) · [Workflow runs](https://github.com/aryandas079/Haze_website/actions/workflows/pages.yml)

The Pages source is GitHub Actions. The [workflow](../.github/workflows/pages.yml) installs the locked dependencies, checks TypeScript, builds Astro and validates the generated site. Pull requests only run the build. A push to `main` or a manual run on `main` publishes `dist/` to the `github-pages` environment.

The public URL includes the case-sensitive path `/Haze_website/`. The workflow sets `PAGES_BASE` for Astro and the output checker. Keep links relative to `import.meta.env.BASE_URL`. The `docs/` directory contains maintainer guides only.

## Reproduce the Pages build

From the repository root in PowerShell, after installing dependencies, run

```powershell
$env:PAGES_BASE = '/Haze_website/'
bun run lint
bun run build
node scripts/check-pages.mjs
bun run preview
```

Visit [the local Pages preview](http://127.0.0.1:3000/Haze_website/). Stop the preview with Ctrl+C and run `Remove-Item Env:PAGES_BASE` to restore the default local root.

## Verify a release

Check that the deployed commit matches the intended main commit. Open the public homepage, switch to Project view and refresh a detail page. Check the browser network panel for failed stylesheet, script or manifest requests.

- If the site returns 404, check Settings → Pages and the latest deploy job. Confirm the environment permits main.
- If an asset returns 404, verify the repository path and rebuild. A repository rename or custom domain may require changing both the workflow base and Astro site URL.
- If a project is missing, check its visibility, featured topic and GitHub API availability. Run the workflow again to refresh the build-time preview maps.

## Recovery

For a transient failure, rerun the failed job. To undo a bad publication, create a branch from main, revert the offending commit with `git revert`, and merge the reviewed fix through a pull request. Verify the resulting deployment and public URL.
