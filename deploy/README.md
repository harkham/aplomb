# Putting Aplomb online

On your own computer, `npm start` or [Docker Compose](../docker-compose.yml) is enough. This folder is for a small
Kubernetes server (k3s) reachable over SSH, with Traefik, cert-manager, Docker and a local registry (`localhost:5000`).

> [!IMPORTANT]
> Aplomb has no password of its own. Anyone who gets in sees every project and uses your ChatGPT plan. Online, Traefik must
> ask for a password first: that is the `APLOMB_AUTH` middleware. If it does not exist, Traefik serves nothing.
> Only share links (`/voir/…`) open without it, on a separate port where the rest of the app does not exist.

## First time

1. Create the namespace, and the middlewares if your cluster has none:
   [`middlewares.example.yaml`](middlewares.example.yaml) has all three, with the commands.
2. Copy [`config.env.example`](config.env.example) to `config.env` and fill in your values. Git ignores that file.
3. Run `deploy/deploy.sh --try` to build the image on the server and check that it starts, then `deploy/deploy.sh`.
4. Run `deploy/connect-codex.sh` to connect the server's Codex to your ChatGPT account, and open the link it prints.
5. In a private window, check that the address asks for a password.

## Updating

`git pull`, then `deploy/deploy.sh`. It waits for the images being created, and a version that does not start never
replaces the one online. To deploy a given version, check out its tag first: `git switch --detach v0.1.0`.

The projects stay on the server's volume. The ones on your computer are not copied there.

## What is here

| File | Role |
| --- | --- |
| `Dockerfile` | The image: the app, Codex, and what it takes to read HEIC photos |
| `k8s.yaml` | Service, volume, Deployment, network rules and Ingress; the words in capitals are your values |
| `deploy.sh` | Sends the code, builds, tries, then applies |
| `connect-codex.sh` | Signs the server's Codex in to ChatGPT |
| `idle.mjs` | Says whether images are being created |
| `config.sh`, `config.env.example` | Reading your values |
