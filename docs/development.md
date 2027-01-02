# Developing Aplomb

Node runs the TypeScript of the server directly (22.18 or later). The server uses Hono, sharp and pdf-lib. The interface
is written in React with Vite, three.js for the 3D view and Leaflet for the maps. There is no database: a project is a folder.

[CONTRIBUTING.md](../CONTRIBUTING.md) covers commits, checks and releases. The [user guide](guide.md) describes each screen
and its limits, in French.

## Commands

| Command | Role |
| --- | --- |
| `npm start` | build the interface, then serve everything on http://localhost:4173, for this computer only |
| `npm run partage` | the same, open to the local network with a key in the link |
| `npm run dev` | reload on every change, on http://localhost:5173 |
| `npm run check` | types and tests |
| `npm run build` | build the interface into `dist/` |
| `node examples/maison-3d.ts <address> <project id>` | give a project an invented house, to try the 3D view |

The tests run the real server on throwaway data with a fake Codex: nothing is sent to OpenAI. `test/rail.test.ts` renders a
component to HTML through Vite, without a browser. To work on the interface without spending your quota, point `CODEX_BIN` at
a script of your own and `APLOMB_DATA` at a copy of your data.

## Environment variables

| Variable | Role |
| --- | --- |
| `PORT`, `HOST` | where the server listens: 4173 and 127.0.0.1 by default |
| `APLOMB_DATA` | the data folder, `data/` by default |
| `CODEX_BIN`, `CODEX_HOME` | the Codex command, and the folder of its sign-in |
| `CODEX_LIMIT` | how many seconds a request may take before Aplomb gives it up: 120 by default |
| `APLOMB_MODEL_URL` | where the server finds the outline model of « Toucher »: Hugging Face by default. The files must be the same ones |
| `APLOMB_URL` | the public address, only behind a password asked for before the app |
| `GUEST_PORT` | a port that only serves share links, without a password |

## How an image is made

1. **Zones.** Codex paints the photo in flat colors: one per wall face and per roof, then joinery and ground. The result
   becomes a mask made of parts, that you can leave as they are, split or draw. A mask corrected by hand guides the detection
   on the other photos of the folder. In a room (`inside` on the folder), only the walls are painted, and they all belong to
   the zone `interieur`.
2. **Material.** Codex redraws the photo with one material on one zone, over every part that may change: placing it on another
   building of the same photo needs no new image.
3. **Assembly.** Through the mask, the server puts only that zone back on the real photo. Outside the zones that change, the
   photo is untouched, pixel for pixel. This is also why materials combine instantly once they exist.

« Toucher » corrects the zones by hand without Codex: a small outline model (SAM 2.1, through ONNX Runtime) runs in the
browser, in a worker, on the graphics card when there is one. It gives outlines and nothing else: the user says what they are.
The server downloads its files once, checks their fingerprint and keeps them in `data/modeles/`. Rubble walls are
where it fails: a frame around the wall gives far better results than a point.

Codex runs with its terminal, web access and connected apps turned off: a text typed in the interface cannot run
anything on the machine.

## Code layout

| File | Role |
| --- | --- |
| `server/codex.ts` | runs `codex exec`, chooses the model, reads the quota |
| `server/prompts.ts` | what Codex is asked: this is where the quality of the images is tuned |
| `server/jobs.ts` | assembling, detecting zones, retouching, rendering, correcting, repeating on another photo |
| `server/layers.ts` | the mask, and putting renders back on the real photo. Its colors must match those named in `server/prompts.ts` |
| `server/warp.ts` | perspective: places a model on the photo, straightens an object, measures where the AI drew it |
| `server/export.ts`, `server/presentation.ts` | PDF boards and ZIP, the presentation for a client |
| `server/filing.ts`, `server/maps.ts` | the file for the town hall, and the IGN public services it needs |
| `server/drawing.ts` | the line drawing of a facade, from the mask |
| `server/share.ts` | the pages open to whoever has the link, and their comments |
| `server/touch.ts` | downloads, checks and serves the outline model |
| `server/measure.ts`, `shared/prices.ts` | areas and usual prices |
| `shared/areas3d.ts` | areas and budget from the 3D model, by sampling its surfaces: what another building hides does not count |
| `server/model.ts` | takes what was chosen in 3D to the photos: which building of the model each part of a photo shows, then its finish |
| `server/pdf.ts` | the layout all PDFs share |
| `server/home.ts` | what the home page shows of each project |
| `server/store.ts` | reading, saving and converting projects |
| `server/copies.ts` | the daily copies and the trash. A copy shares its images with the project through hard links: never write an image again under the same name |
| `shared/types.ts` | what a project is made of |
| `shared/pans.ts` | the parts of the mask (one per wall face, roof or door): how they are stored in the PNG, split, and snapped to a corner |
| `shared/looks.ts` | what a photo wears: a finish per zone, and `own` for the buildings that differ from it |
| `shared/montage.ts` | the address of an assembled photo. Two looks that show the same thing have the same address: compare them this way |
| `shared/levels.ts` | where a roof or a wall changes height, read from its outline: two buildings that touch are two parts |
| `shared/filing.ts` | which documents are required, what they still lack, and which sides changed since they were declared |
| `shared/wall.ts`, `shared/plan.ts` | the wall around an element, and the geometry of a wall in a photo |
| `shared/spot.ts` | what a gesture on the photo means: a loop surrounds, a line follows |
| `shared/touch.ts` | « Toucher »: the files of the model, its outlines at the size of the photo, and how a selection joins the mask |
| `shared/tint.ts`, `shared/paints.ts` | repainting a photo, and the colors offered. Paint covers an indoor wall entirely, but leaves the pattern of a wallpaper laid on it |
| `shared/same.ts` | what changed on a photo, and what is left to repeat on another |
| `shared/variants.ts` | whole-house projects |
| `shared/catalog.ts` | the catalog; its samples are in `web/public/catalogue/` |
| `shared/maquette.ts` | the format of the 3D model |
| `web/src` | the interface; `Home.tsx` lists the projects, `Kept.tsx` shows their backups and the trash, `Band.tsx` shows the sides of the house with one plumb line across them, `Renders.tsx` edits a photo, `Rail.tsx` lists the folders and the photos beside it, `Assemble.tsx` joins several photos into a wider one, `Where.tsx` chooses one building of the photo, `Tries.tsx` shows it in several colors, `ToPhotos.tsx` sends the choices of the 3D view to the photos, `Layer.tsx` shows the zones to choose from, `Painter.tsx` splits and draws them, `touch.worker.ts` finds an outline for it, `icons.tsx` draws the icons of its buttons, `Spot.tsx` circles the place to retouch, `Placer.tsx` places an element, `viewer.ts` builds the 3D view, `light.ts` and `finish.ts` light it |

The interface, the comments in the code and the names stored in projects are in French.

## Visual identity

Everything starts from the logo (`assets/`, redrawn in `web/src/Logo.tsx`): an A shaped like a gable, stones on the left,
render on the right, a plumb line in the middle. In French, *d'aplomb* means perfectly upright.

- **Slate** `#202c35`: the house today. **Shutter blue** `#1b588f`: the project, and the buttons that move it forward.
- **Lichen** `#e3b23c`: the plumb line, so the place where you are (tab, chosen photo, before/after cursor).
- **Sky** `#a9cfee`: behind the current project, on the home page only.
- Labels and color swatches follow the slope of the legs of the A (27.5°).
- On slate, the `.nuit` class switches to the dark version of the logo: white, `#7fb2e0`, lichen.
- Titles in National Park 600, text in Atkinson Hyperlegible Next.

Exported documents follow the same rules without the name Aplomb: they carry the name of the company.
