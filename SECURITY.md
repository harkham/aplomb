# Security

## Reporting a vulnerability

Do not open a public issue. Use
[Report a vulnerability](https://github.com/harkham/aplomb/security/advisories/new) in the Security tab: only the
maintainer can read it. French is welcome.

Say which version you use (it is shown at the bottom of the settings), how to reproduce the problem, and what an attacker
could do with it. Leave out addresses, share links and photos of a real home.

## Supported versions

Fixes go into the [latest release](https://github.com/harkham/aplomb/releases/latest). Update before you report a problem.

## What to know

Aplomb has no accounts and no password. By default it only answers this computer. `npm run partage` opens it to the local
network with a key in the link. Online, it must sit behind a password: see [deploy/README.md](deploy/README.md).

## What helps most

- a share link that shows more than its own project, or still works once sharing has stopped;
- a request from another site or from the network that gets through without the key;
- a text or a photo that makes Codex do anything other than answer with an image;
- a file read or written outside the data folder.
