<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo-fond-sombre.svg">
    <img src="assets/logo.svg" width="320" alt="Aplomb">
  </picture>
</p>

<p align="center">
  <strong>See your house after the renovation, before the work starts.</strong>
</p>

<p align="center">
  <a href="https://github.com/harkham/aplomb/releases/latest"><img src="https://img.shields.io/github/v/release/harkham/aplomb?color=1b588f" alt="Latest release"></a>
  <a href="https://github.com/harkham/aplomb/actions/workflows/release.yml"><img src="https://img.shields.io/github/actions/workflow/status/harkham/aplomb/release.yml?branch=main&label=checks" alt="Checks"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/harkham/aplomb?color=e3b23c" alt="MIT license"></a>
</p>

<p align="center">
  <a href="#what-it-does">What it does</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#your-photos-and-your-data">Your data</a> ·
  <a href="#documentation">Documentation</a> ·
  <a href="CHANGELOG.md">Changelog</a> ·
  <a href="CONTRIBUTING.md">Contributing</a>
</p>

<p align="center">
  🇬🇧 English · 🇫🇷 <a href="README.fr.md">Français</a>
  <br>
  <em>The interface is in French.</em>
</p>

<p align="center">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="docs/before-after.jpg">
    <img src="docs/demo.webp" alt="Aplomb at work: a plumb line slides across the photo of an old farmhouse and reveals it with lime render, a tiled roof and a new door, then the walls turn to larch cladding and the roof to slate." width="900">
  </picture>
</p>

Aplomb starts from your own photos of the house, outside and inside. It finds the walls, the roof, the doors and the
ground, then puts the materials you choose on them. You combine, compare and correct, then share the result with your
family, a craftsperson or the town hall.

The images are made by [Codex](https://developers.openai.com/codex/cli) with your ChatGPT plan: no API key is needed.
Everything else runs on your computer, in a single Node process without a database. In French, *d'aplomb* means perfectly
upright, like a wall checked with a plumb line.

## What it does

### Change one part, keep the rest of the photo

Pick a wall, the roof, the shutters or the ground, then one of the 51 finishes of the catalog, or a photo of a product you
have seen. Only that part changes: everywhere else, your photo stays as it is. Once a finish exists, it combines
with the others instantly. The color chart repaints a wall or shutters right away, without using your ChatGPT quota.

Aplomb tells each wall and each roof apart. Each building can have its own finish: slate on the house, metal on the barn.
Touch the ones to leave as they are: the other photos of the same side follow.

What you did on one photo can be repeated on another photo of the same side of the house, taken from a different angle.

### Paint and paper a room

Make a folder for a room, and Aplomb finds its walls, its ceiling, its floor and its doors behind the furniture. Paint them in
any color right away, without using your quota, and compare up to four colors side by side. Or try a wallpaper, wood panelling,
tiles or a parquet floor: from the catalog, or from the photo of a product seen in a shop. One wall can be blue and the others papered with flowers. The background of a
wallpaper changes color too, and its pattern stays.

### Compare whole projects, with a budget

![Three projects side by side: lime render and tiles, larch and slate, white render and slate, each with its price range and its image.](docs/whole-house.jpg)

Up to three complete projects side by side, one photo per side of the house. Aplomb estimates the areas from the photo and
gives a price range based on usual French prices, or on the quotes you enter.

### Add a door or a window at its real size

![Placing a door on the photo: its width and height are in meters, and the existing door gives the scale.](docs/element.jpg)

Take a model from the catalog or a photo of a real product, and give its size in meters. An existing door sets the scale,
then the door or window is built into the wall with its lintel, its surround and its shadows.

### Walk around it in 3D

![The 3D view: a stone house with a red door, and its barn clad in larch.](docs/3d.jpg)

This is an early feature. When a project has a 3D model, you turn around the house and change a material once for every
angle, with no waiting and no quota. The budget is measured on the model, hidden slopes included, and your choices can then be
taken to the real photos. The model does not build itself yet: its measurements are written in a file, and
[an example](examples/maison-3d.ts) is included.

### Prepare the file for the town hall

![The town hall page: the documents to attach, those that are ready and those that still need something.](docs/town-hall.jpg)

In France, changing a facade usually calls for a *déclaration préalable*. Aplomb prepares the documents to attach: location
plan, scaled facades before and after, the project in its surroundings, photos and a note on materials. It says which ones
apply, what is missing, and which sides of the house changed since you prepared it.

### And also

- **A link to share**: family or a craftsperson compares before and after and leaves a comment, without an account. You stop
  sharing whenever you want.
- **Exports**: A3 boards in PDF, a presentation in a single file, or a ZIP of all the images.
- **Retouching in one sentence**: "remove the car", "open the shutter". Circle the place on the photo, or let
  Aplomb find it.
- **Your phone**: the pages adapt to it, and iPhone photos (HEIC) are accepted.

> [!NOTE]
> The images are simulations, and the areas and prices are estimates. Check everything on site before you decide or sign a
> quote. Opening a load-bearing wall calls for a professional.

## Quick start

You need [Node](https://nodejs.org) 22.18 or later, and [Codex](https://developers.openai.com/codex/cli) signed in to a
ChatGPT account:

```bash
npm install -g @openai/codex
codex login

git clone https://github.com/harkham/aplomb.git
cd aplomb
npm install
npm start
```

1. Open http://localhost:4173 and create a project.
2. In **Photos**, make a folder for each side of the house, or for each room, and drop your photos in it.
3. In **Modifier** (edit), open a photo and choose **Détecter les zones** (detect the zones).
4. Choose a part of the house, then a material. The image is ready in about a minute.

`npm run partage` also opens Aplomb to the other devices on your wifi, with a key in the link.

### With Docker

In an empty folder:

```bash
curl -O https://raw.githubusercontent.com/harkham/aplomb/main/docker-compose.yml
docker compose up -d
docker compose exec aplomb codex login --device-auth
```

The last command prints a link and a code. If ChatGPT refuses it, turn on device code login in its security settings first.

Aplomb has no password of its own. To put it online, follow [deploy/README.md](deploy/README.md): it must sit behind one.

### Updating

`git pull && npm install && npm start`, or `docker compose pull && docker compose up -d`. Your projects stay in place.
The [changelog](CHANGELOG.md) says what is new, and the settings show the version you have.

## Your photos and your data

- **Everything is in the `data/` folder** (a volume with Docker): one folder per project. Copy it to another disk to
  back it up.
- **A mistake can be undone**: Aplomb keeps a copy of each project for every day it changed, and deleted projects stay in the
  trash. Both last 30 days, on the same disk.
- **The photos Codex works on are sent to OpenAI**, with your instructions. Photos lose their metadata as they arrive in
  Aplomb, GPS position included.
- **Outlining a surface by touching it** happens on your own device. The first time, the server downloads the outline model from
  Hugging Face. No photo is sent.
- **The address of the house** goes only to the French public map service (IGN), if you use the town hall page.
- **Codex runs locked down**: no terminal, no web, no connected apps. A text typed in Aplomb cannot run anything.

An image uses about 1% of the 5-hour quota of a ChatGPT Plus plan, measured in December 2026. The settings show what you
have used.

To report a vulnerability, see [SECURITY.md](SECURITY.md).

## Documentation

| | |
| --- | --- |
| [User guide](docs/guide.md) | each screen in detail, its limits and the sources of the prices (in French) |
| [Development](docs/development.md) | commands, settings, how an image is made, code layout, visual identity |
| [Contributing](CONTRIBUTING.md) | commits, versions and releases |
| [Putting it online](deploy/README.md) | Kubernetes (k3s) |

## License and credits

[MIT](LICENSE): you can use, change and share Aplomb, as long as you keep the copyright notice.

The farmhouse in the screenshots, and in the example of the home page, is a [public domain photo](https://commons.wikimedia.org/wiki/File:Bauernhaus_Paulushofen_(Beilngries).jpg)
by Kd6=dra (CC0), and the 3D house is invented. The sky comes from
[Poly Haven](https://polyhaven.com/a/kloofendal_48d_partly_cloudy_puresky) and the grass from
[ambientCG](https://ambientcg.com/view?id=Grass004) (CC0). The fonts,
[National Park](server/fonts/national-park-LICENSE.txt) and
[Atkinson Hyperlegible Next](server/fonts/atkinson-hyperlegible-next-LICENSE.txt), keep their own license. The outlines come from
[SAM 2.1](https://github.com/facebookresearch/sam2) by Meta (Apache 2.0),
[converted for the browser](https://huggingface.co/onnx-community/sam2.1-hiera-small-ONNX) and run by
[ONNX Runtime](https://github.com/microsoft/onnxruntime) (MIT).
