# Aplomb

Shows a house after its renovation, from its own photos: a Hono server (Node, TypeScript run directly, no database) and a
React interface (Vite) in `web/`. Codex makes the images. `docs/development.md` says what is where, `docs/guide.md`
describes each screen and its limits: read them before touching a part you do not know.

## Commands

- `npm run check`: types and tests, with a fake Codex. Nothing is billed.
- `npm run dev`: the app with reloading, on http://localhost:5173. It uses the real data in `data/`: set `APLOMB_DATA` to a
  copy, and `CODEX_BIN` to a fake script, unless the change is about the images themselves.

## Conventions

- Commits follow Conventional Commits, in English, for example `feat(catalog): add lime wash`. Release Please handles
  versions and the changelog: never edit them by hand. See CONTRIBUTING.md.
- Git messages, pull requests, tests and documentation are in English. The interface, the comments in the code and
  `docs/guide.md` are in French, with plain words: the people who use Aplomb are not technical.
- Comments say what the code does not show (the reason, the limit, the pitfall).
- A change in behavior comes with a test in `test/`. `README.md` and `README.fr.md` say the same thing: change both together.
- Saved projects must keep opening: a change to their format comes with a conversion in `server/store.ts`.
- Everything must work on a phone.

## The repository is public

Never put real data in the code, the tests, the documentation, the screenshots, commit messages or pull requests: no photo
of a real client's house, address, land parcel, domain, server name or person. `data/` (projects and photos), `private/`
(notes) and `deploy/config.env` (your server) are ignored by git. The screenshots in `docs/` show a public domain photo and
an invented house.
