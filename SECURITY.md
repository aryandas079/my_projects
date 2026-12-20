# Security

Report suspected vulnerabilities privately to the repository owner. Use GitHub private vulnerability reporting if available, or contact the owner through a private channel listed on [the maintainer profile](https://github.com/aryandas079). Avoid posting sensitive details in public issues.

Include the affected URL or commit, browser version, observed impact and a minimal reproduction with sensitive information removed.

## Publication boundary

The Pages site is public. Files under `public/`, generated HTML, client bundles and JSON manifests are visible to visitors. Keep credentials and personal data out of those files. The site reads public GitHub data without a client token. The deployment job uses GitHub Actions permissions to publish the built artifact.

Review changes to README rendering, external links, storage and workflows carefully. Treat data from repositories and cached browser values as untrusted.
