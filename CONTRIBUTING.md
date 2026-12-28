# Contributing to Aplomb

Use Node.js 22.18 or later and npm. `npm ci` installs the dependencies and turns on the local check of commit messages.
Run `npm run check` to check types and run the tests. [docs/development.md](docs/development.md) describes the commands,
the code layout and how an image is made.

## Language

Commits, pull requests, tests and documentation are in English. The interface, the comments in the code and
[the user guide](docs/guide.md) are in French: the people who use Aplomb read French. Say "photo", "dossier" and "zones" on
screen, never technical words. `README.md` and `README.fr.md` say the same thing: change both together.

## Commits and versions

Write messages in English, in the [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) format. CI also
checks the title of pull requests, because it can become the merge message.

| Example | After 0.4.2 | After 1.4.2 |
| --- | --- | --- |
| `fix(share): keep the link after a restart` | 0.4.3 | 1.4.3 |
| `perf(3d): build the roofs faster` | 0.4.3 | 1.4.3 |
| `feat(catalog): add lime wash` | 0.5.0 | 1.5.0 |
| `feat!: change the project format` | 0.5.0 | 2.0.0 |

A `BREAKING CHANGE:` line at the end of the message also marks a breaking change.
The types `docs`, `test`, `refactor`, `build`, `ci` and `chore` do not trigger a release on their own.

## Releases

1. Every push to `main` runs the CI checks.
2. Once they pass, Release Please opens or updates a pull request that gathers the changes to release.
3. Read the version number and the changelog. Merge that pull request when you want to release.
4. After the checks on `main`, Release Please creates the `vX.Y.Z` tag and the GitHub release, and the Docker image is
   published on `ghcr.io/harkham/aplomb` as `X.Y.Z`, `X.Y` and `latest`.

Versions start at **0.1.0**. Never change a version number by hand: Release Please maintains `package.json`, the lockfile, the manifest and the
changelog. To force a number in exceptional cases, add a line such as `Release-As: 0.3.0` at the end of a commit message.
The settings of the app (Réglages) show the version and the commit it was built from.

Releasing and [putting a version online](deploy/README.md) are independent.
