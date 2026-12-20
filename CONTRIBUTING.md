# Contributing

Start a branch from the latest `main`. Use the [local setup](README.md#run-locally), keep the change focused, and include `bun.lock` when dependencies change.

Run `bun run lint`, `bun run build` and `node scripts/check-pages.mjs`. For changes to navigation or asset paths, also run the [Pages build](docs/DEPLOYMENT.md#reproduce-the-pages-build).

## Browser checks

1. Scroll down and back up. The artwork should change focus while the name and cursor stay sharp.
2. Switch views with the keyboard. Flip a card and open the same project from the galaxy. Check that the project links agree.
3. Test a repository with a release and one without. Check the Website link against the repository homepage.
4. Open a project directly, refresh, then return to the deck. Check the layout on a narrow screen.
5. Enable sound, launch, switch views and mute. Confirm that muted interactions stay silent.

Open a pull request into `main` with a summary and the checks performed. Include screenshots for visual changes. Keep generated output, dependencies, local caches and secrets out of commits.
