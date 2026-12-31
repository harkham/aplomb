import { isIndoor, type Material, type Placement, type Project, type View, type Zone } from '../shared/types.ts'

const quote = (s: string) => `«${s.trim().replaceAll('»', '"')}»`

const labelSchema = (description: string) => ({
  type: 'object',
  additionalProperties: false,
  required: ['libelle'],
  properties: { libelle: { type: 'string', description } },
})

export const ASSEMBLE_SCHEMA = labelSchema("Toujours 'ok'.")

/** Le même travail dans une pièce : rien n'y est « façade », et ce qu'il ne faut pas toucher n'est pas la même chose. */
const assembleRoomPrompt = (count: number, view: View) => `Call the image_gen tool exactly once, as an edit of the ${count} attached photos. Then answer with the JSON {"libelle":"ok"}.

The attached images are photos of the same room (${quote(view.name)}), ordered from left to right.
Task: reconstruct ONE single continuous photograph of these walls, as if the photographer had used a wider lens from the same spot.
- Align the overlaps: an element visible in several photos must appear only once.
- Reproduce every door, window, socket, moulding, radiator, piece of furniture and object exactly where it is, with the right count and proportions. Do not add, remove, restyle or tidy anything.
- If one photo cannot be aligned with the others, use it only to check details. Do the best possible with the rest.
- Even out exposure. No visible seam, no text, no border.
Choose the landscape format that fits the room.`

export const assemblePrompt = (count: number, view: View) => view.inside ? assembleRoomPrompt(count, view) : `Call the image_gen tool exactly once, as an edit of the ${count} attached photos. Then answer with the JSON {"libelle":"ok"}.

The attached images are photos of the same building facade (${quote(view.name)}), ordered from left to right.
Task: reconstruct ONE single continuous photograph of the whole facade, as if the photographer had stepped back with a wider lens.
- Align the overlaps: an element visible in several photos must appear only once.
- This is a survey document for an engineering office. Reproduce every opening, shutter, dormer, chimney, gutter, dressed stone and plant exactly where it is, with the right count and proportions. Do not add, remove, restyle or beautify anything.
- If one photo cannot be aligned with the others, use it only to check details. Do the best possible with the rest.
- Even out exposure and remove lens flare. No visible seam, no text, no border.
Choose the landscape format that fits the facade.`

/** Repérage des zones. Les couleurs doivent rester celles de `PALETTE` dans layers.ts. */
const SEGMENT_COLORS = `Paint every pixel with one of these flat colours, no texture, no shading, no gradient, no outline, no text:
- masonry walls of the property (stone, brick or render), side wings and gables included: ONE COLOUR PER WALL FACE. A wall face is one flat wall of one building. Two walls that meet at a corner, a wing and the building behind it, or two attached buildings of different height or different stonework are different faces and never share a colour. Going from left to right in the photo, the first face is pure red #FF0000, the second is pure magenta #FF00FF, the third is orange #FF8000, the fourth is pink #FF80C0, the fifth is light lilac #C8A0FF. If there are more faces, start again with red. The whole face keeps its single colour, above, below and between its openings;
- roof covering (slate, tiles, metal), dormer roofs included: ONE COLOUR PER ROOF. A roof is one plane of one building. Wherever the ridge or the eaves step up or down, another roof starts. A roof that passes behind another, a lower roof attached to a taller building, and two slopes that meet along a valley are different roofs and never share a colour, even with the same slates. Only a dormer keeps the colour of the roof that carries it. Going from left to right, the first roof is pure blue #0000FF, the second is cyan #00FFFF, the third is violet #8000FF, the fourth is blue grey #6090C0. If there are more roofs, start again with blue, never beside a roof of the same colour;
- pure green #00FF00: joinery: windows with their frames and glass, doors, shutters, roof windows;
- pure yellow #FFFF00: ground surfaces that could be paved: driveway, courtyard, terrace, path (not grass, not planting);
- pure black #000000: everything else: sky, dressed stone surrounds and corner stones around openings, lintels, sills, gutters and downpipes, chimneys, plants, pots, vehicles, objects, grass, neighbouring buildings and their walls.
Plants and objects in front of a wall are black: cut them out of the wall precisely.`

const SEGMENT_CHECK = 'Check before finishing: the colour of the walls changes exactly along each corner between two walls, the colour of the roofs changes exactly where one roof ends against another, each window and door has a black band around it where the dressed stone surround is, and every chimney is black.'

/** Dans une pièce. Ces couleurs doivent rester celles de `ROOM_PALETTE`, dans layers.ts. */
const ROOM_COLORS = `Paint every pixel with one of these flat colours, no texture, no shading, no gradient, no outline, no text:
- walls of the room: ONE COLOUR PER WALL FACE. A wall face is one flat wall. Two walls that meet at a corner, a chimney breast and the wall behind it, or the side of a recess are different faces and never share a colour. Going from left to right in the photo, the first face is pure red #FF0000, the second is pure magenta #FF00FF, the third is orange #FF8000, the fourth is pink #FF80C0, the fifth is light lilac #C8A0FF. If there are more faces, start again with red. The whole face keeps its single colour, above, below and between the doors, windows, pictures and furniture, up to the ceiling and down to the skirting board. A sloping wall under the roof is a wall if it has the same finish as the walls;
- ceiling, sloping parts finished like the ceiling included: pure blue #0000FF, all of it, between the beams and around the lamps;
- floor of the room, whatever its covering: pure yellow #FFFF00, up to the skirting boards and around the feet of the furniture. A rug lying on it is an object, not the floor;
- woodwork that is usually painted together: interior doors with their frames, cupboard doors built into a wall, skirting boards: pure green #00FF00. Not the windows;
- pure black #000000: everything else: beams, cornices, windows with their frames and sills, curtains and blinds, radiators, pipes, sockets and switches, lamps, pictures and posters, mirrors, shelves, furniture, kitchen units, appliances, plants, people, animals, objects, and what is seen through a window or an open door.
Furniture, plants and objects in front of a wall or standing on the floor are black: cut them out precisely, and paint the small pieces of wall or floor seen between them.`

const ROOM_CHECK = 'Check before finishing: the colour of the walls changes exactly along each corner between two walls, the whole ceiling is blue, the whole floor is yellow, doors and skirting boards are green, and every window, picture, rug and piece of furniture is black.'

const coloursOf = (inside?: boolean) => (inside ? [ROOM_COLORS, ROOM_CHECK] : [SEGMENT_COLORS, SEGMENT_CHECK])

export const segmentPrompt = (inside?: boolean) => `Call the image_gen tool exactly once, as an edit of the attached photo. Then answer with the JSON {"libelle":"ok"}.

Pass everything below to image_gen word for word, without summarising: every colour rule matters.

Turn the attached photo into a segmentation map of the same scene, exactly aligned with it: same framing, same aspect ratio, every outline at the same pixel position.
${coloursOf(inside).join('\n')}`

/**
 * Le même repérage, en suivant les choix déjà faits sur une photo prise d'un autre angle. Chaque mur y garde sa couleur :
 * c'est elle qui dira, au retour, lesquels ont été laissés tels quels. `wallsOnly` : l'autre pièce date d'avant la 0.10, son plafond
 * et son sol n'y sont en noir que parce que personne ne les a cherchés.
 */
export const segmentLikePrompt = (base: boolean, inside?: boolean, wallsOnly = false) => `Call the image_gen tool exactly once, as an edit of image 1, and give it the three images. Then answer with the JSON {"libelle":"ok"}.

Pass everything below to image_gen word for word, without summarising: every colour rule matters.

Image 1: the photo to turn into a segmentation map.
Image 2: another photo of the same ${inside ? 'room' : 'property'}, taken from another angle.
Image 3: the segmentation map of image 2, already checked and corrected by the owner. Same framing as image 2.

Turn image 1 into a segmentation map of its own scene, exactly aligned with image 1: same framing, same aspect ratio, every outline at the same pixel position as in image 1. Images 2 and 3 only tell which surfaces are concerned: never copy their framing or their outlines.
${coloursOf(inside)[0]}${base ? '\n- pure white #FFFFFF: only the lower band of the walls that is white in image 3, up to the same height on the same walls.' : ''}

Image 3 wins over these rules, and over the left to right order. ${inside
  ? `First recognise in image 1 each wall of image 2, by its door, its windows, its furniture and its place. Seen from the other end of the room, left and right are swapped. Then:
- a wall face that has a colour in image 3 gets exactly that same colour in image 1, wherever it stands in image 1;
- a wall face that image 2 does not show gets one of the wall colours that image 3 does not use;`
  : `First recognise in image 1 each building, wall and roof of image 2, by its openings, its materials and its place. Then:
- a wall face or a roof that has a colour in image 3 gets exactly that same colour in image 1, wherever it stands in image 1;
- a wall face or a roof that image 2 does not show gets one of the wall or roof colours that image 3 does not use;
- two roofs or two walls that share a colour in image 3 keep it, even if they are at different heights;`}
- a ${wallsOnly ? 'wall' : 'surface'} that is black in image 3 was left out by the owner: the same one is entirely black in image 1 too.${wallsOnly ? ' Image 3 says nothing about the ceiling, the floor, the doors and the skirting boards: paint them in image 1 with their colours.' : ''}
${coloursOf(inside)[1]}`

export const VARIANTS: Record<number, { title: string; prompt: string }> = {
  1: {
    title: 'Fidèle au matériau',
    prompt: 'the most literal reading of the reference: same colour, same unit size, same joints, same texture, same density.',
  },
  2: {
    title: 'Version plus claire et plus sobre',
    prompt: 'the same material in a slightly lighter and calmer execution a craftsman could deliver (lighter tint, smoother or more even finish). The difference with the sample must be visible but still clearly the same product.',
  },
  3: {
    title: 'Version plus marquée',
    prompt: 'the same material in a slightly bolder execution a craftsman could deliver (deeper tint, more relief or contrast, more visible units). The difference with the sample must be visible but still clearly the same product.',
  },
}

const label = labelSchema(
  'En français, 3 à 8 mots, ce qui distingue visuellement ce rendu, sans jargon ni nom de produit. Ex. : « Joints beiges larges, pierres peu visibles »',
)
export const RENDER_SCHEMA = {
  ...label,
  required: ['libelle', 'materiau'],
  properties: {
    ...label.properties,
    materiau: { type: 'string', description: "En français, 2 à 6 mots : le matériau que montrent les photos d'exemple, puis sa couleur, tels que tu les vois. Ex. : « Ardoise naturelle, gris bleuté », « Papier peint à fleurs, rose et vert »" },
  },
}

/** Pour chaque zone : ce qu'on change, ce qu'on y ignore dans la photo d'exemple, et les règles de l'art. */
const TRADE: Record<Zone, { what: string; ignore: string; area: string; rules: string[] }> = {
  mur: {
    what: 'wall finish',
    ignore: 'roof, gutter, ground, surroundings and shape',
    area: 'every masonry wall of the property visible in image 1 receives the finish, including side wings, returns and annexes. The facade name is only a label, it does not limit the area. Garden walls, low walls and neighbouring buildings are not treated.',
    rules: [
      'Only the walls receive the finish. Dressed stone surrounds of windows and doors, lintels, sills and corner stones stay as they are.',
      'Realistic scale: compare with the size of the doors and windows.',
      'If the finish leaves part of the old stones visible (pointing, "pierres vues"), it only fills the joints and laps over the stone edges. The stones that show are the real ones of image 1: same position, size, colour and irregular shape. Never invent a regular pattern of small identical stones. First estimate from the reference which percentage of the wall is visible stone, and how large the biggest stones are; state both in the image prompt and match them.',
      'If the reference shows two zones (for example a smooth band under the gutter), reproduce them only where the wall allows it.',
      'The finish follows the relief, the perspective and the shadows of the wall, and stops cleanly at gutters, openings and ground.',
    ],
  },
  soubassement: {
    what: 'finish for the base of the walls (plinth)',
    ignore: 'upper wall, roof, ground, surroundings and shape',
    area: 'only the lower band of the walls, from the ground up to the top edge of the marked area, with one clean horizontal upper edge.',
    rules: [
      'The wall above the band does not change.',
      'Realistic scale: compare with the size of the doors and windows. Follow the relief, the perspective and the shadows of the wall.',
    ],
  },
  toit: {
    what: 'roof covering',
    ignore: 'walls, gutters, sky, surroundings and roof shape',
    area: 'every roof slope of the property visible in image 1, including dormer roofs and annexes. Neighbouring buildings are not treated.',
    rules: [
      'Roof geometry is unchanged: ridges, valleys, eaves, pitch, dormers, roof windows, chimneys, flashings and gutters stay exactly where they are. Ridge pieces match the new covering.',
      'Courses are horizontal and parallel to the eaves (seams and ribs run from ridge to eaves), and follow the perspective of each slope.',
      'Realistic scale: count how many courses fit between eaves and ridge, comparing with the height of the doors, and keep that number.',
      'The new covering is clean: no moss, no lichen, no patch from the old one. Keep the light and the cast shadows of image 1.',
    ],
  },
  menuiserie: {
    what: 'finish of the doors, shutters and window frames',
    ignore: 'shape of the doors and shutters, walls and surroundings',
    area: 'the doors, shutters and window frames visible in image 1.',
    rules: [
      'Only colour and surface change. Shape, boards, mouldings, hinges, handles, opening position and glass stay exactly as they are. The reflections in the glass do not change.',
      'The old colour must not show through. Keep the light and shadows of image 1 on the new surface.',
    ],
  },
  sol: {
    what: 'ground surface',
    ignore: 'buildings, plants, edges and surroundings',
    area: 'the driveway, courtyard, terrace and paths visible in image 1. Grass and planting are not treated.',
    rules: [
      'The ground keeps its level, slope and outline. It meets walls, steps and planting cleanly.',
      'Units get smaller with distance, following the perspective of image 1. Realistic scale: compare with the doors.',
      'Objects, plants and vehicles standing on the ground stay in place, with their shadows.',
    ],
  },
  interieur: {
    what: 'interior wall finish',
    ignore: 'ceiling, floor, furniture, light and shape of the room',
    area: 'every wall of the room visible in image 1. The room name is only a label, it does not limit the area. The ceiling is not treated.',
    rules: [
      'Only the walls receive the finish. Ceiling, floor, skirting boards, cornices, mouldings, doors, windows and their frames, radiators, sockets and switches stay as they are.',
      'The new finish covers the old one entirely: no old colour, pattern, joint, crack or stain shows through.',
      'Paint is one even colour. Its only variations are the light and the shadows already falling on the wall in image 1. Never invent brush marks, clouds or texture.',
      'Wallpaper has a realistic scale: a roll is about 53 cm wide and an ordinary door is about 2.04 m high. Unless told otherwise, the motifs keep the size, spacing and proportions of the reference. They repeat regularly, stay upright, follow the perspective of each wall, turn the corners without a break, and are cut cleanly by doors, windows, ceiling and skirting board.',
      'Boards, panels and tiles have a realistic scale too: compare with the doors and the sockets. Their lines stay plumb and level on the wall, and follow its perspective.',
      'Furniture, pictures, lamps, plants and objects stay in front of the wall, exactly where they are, with their shadows on the new finish.',
    ],
  },
  plafond: {
    what: 'ceiling finish',
    ignore: 'walls, floor, furniture, light and shape of the room',
    area: 'the whole ceiling of the room visible in image 1. The walls are not treated.',
    rules: [
      'Only the ceiling receives the finish. Beams, cornices, lamps, ceiling roses and walls stay as they are.',
      'The new finish covers the old one entirely: no old colour, crack or stain shows through. Paint is one even colour, that only varies with the light of image 1.',
      'Boards and panels have a realistic scale, compared with the doors. Their lines run straight from one wall to the other and follow the perspective of the ceiling.',
    ],
  },
  plancher: {
    what: 'floor covering',
    ignore: 'walls, skirting boards, rugs, furniture, light and shape of the room',
    area: 'the whole floor of the room visible in image 1, under and between the furniture. Rugs are not treated.',
    rules: [
      'Only the floor covering changes. The floor keeps its level and its outline, and meets walls, skirting boards and door sills cleanly.',
      'Realistic scale: compare the width of the boards or tiles with a door, about 83 cm wide. Units get smaller with distance, and their lines follow the perspective of the room towards one vanishing point.',
      'Boards run along the length of the room unless told otherwise. Tiles are laid square to the walls.',
      'Furniture, rugs and objects stay exactly where they are, with their feet on the new floor, their shadows and their faint reflections. The light coming from the windows falls on the new floor as in image 1.',
    ],
  },
  boiserie: {
    what: 'finish of the interior doors and skirting boards',
    ignore: 'shape of the doors, walls, floor and furniture',
    area: 'the interior doors with their frames and the skirting boards visible in image 1. Windows are not treated.',
    rules: [
      'Only colour and surface change. Shape, panels, mouldings, hinges, handles and glass stay exactly as they are, and a door that is open or closed stays so.',
      'The old colour must not show through, unless the finish is natural wood. Keep the light and shadows of image 1 on the new surface.',
    ],
  },
}

/** Consignes saisies par l'utilisateur : de la plus générale à la plus précise. */
function wishes(p: Project, view: View, m: Material, samples: number, inside: boolean): string {
  const lines = [
    // Les consignes générales parlent des façades : « 20 cm sans enduit en bas des murs » n'a rien à faire dans un salon.
    !inside && p.brief.replace.trim() && `- What to replace, and where: ${quote(p.brief.replace)}`,
    !inside && p.brief.keep.trim() && `- What must not be touched: ${quote(p.brief.keep)}`,
    view.instructions.trim() && `- For this ${inside ? 'room' : 'facade'} in particular: ${quote(view.instructions)}`,
    m.notes.trim() && `- About this material: ${quote(m.notes)}${samples ? ' (details to add to what the reference photos show, not another material)' : ''}`,
  ].filter(Boolean)
  if (!lines.length) return 'The client gave no specific instruction: apply the defaults below.'
  return `Client instructions, in French.${inside ? ' They' : ' Some may concern another part of the house: ignore those. The others'} take priority over the defaults below; when two of them conflict, the last one wins:\n${lines.join('\n')}`
}

const ROOM_LOCK = `Keep everything else strictly unchanged, pixel for pixel where possible: camera position, framing and aspect ratio, shape of the room, every wall, ceiling, floor or door that is not being replaced, windows and what is seen through them, curtains, radiators, sockets, lamps, pictures, mirrors, furniture, plants, objects, people, animals, light direction, brightness and cast shadows. Everything in front of the treated surface stays in front of it. No text, no border, nothing added to the room.`

const HOUSE_LOCK = `Keep everything else strictly unchanged, pixel for pixel where possible: camera position, framing and aspect ratio, building shape, every surface that is not being replaced, openings, chimneys, gutters, lamps, plants, objects, animals, vehicles, sky, light direction and cast shadows. Plants and objects in front of the treated surface stay in front of it. No text, no border, no people added.`

const lockOf = (zone: Zone) => (isIndoor(zone) ? ROOM_LOCK : HOUSE_LOCK)

/** Quand il y a des photos, elles sont la seule source : ni le nom du matériau, ni ses mots ne doivent les contredire. */
const samplesRole = (from: number, count: number, m: Material, zone: Zone) => {
  const { what, ignore } = TRADE[zone]
  if (!count) return `No reference photo. The new ${what} is ${quote(m.name)}: rely on this name and on the client instructions, and show the usual appearance of this product.`
  const which = count > 1 ? `Images ${from} to ${from + count - 1}: reference photos` : `Image ${from}: reference photo`
  return `${which} of the new ${what}. ${count > 1 ? 'They are' : 'It is'} the only source for this material: reproduce the very texture you see there. It may be a sample or another ${isIndoor(zone) ? 'room' : 'building'}: take ONLY the material (what it is made of, colour, shape and size of the units, relief, joints, sheen, how much of the old surface stays visible) and ignore the ${ignore}.
Before editing, look at it closely and write in the image prompt exactly what you see of this material, with its precise colour. Do not assume the usual material of this kind of ${isIndoor(zone) ? 'room' : 'house'}, and do not keep the colour or pattern of the old ${what}.`
}

const maskRole = (n: number) => `Image ${n}: mask of image 1, same framing. White = the only area that changes. Black = must stay identical to image 1. Never draw the mask itself.`

/** Une autre photo de la maison, où ce matériau est déjà posé et accepté. */
const likeRole = (n: number, zone: Zone, corrections: string[]) => `
Image ${n}: this same ${isIndoor(zone) ? 'room' : 'house'} from another angle, with the new ${TRADE[zone].what} already in place and approved by the client. It is the authority for the result. Match it exactly, as if both photos had been taken on the same day after the works: same colour, same share of old surface left visible, same size of units, same joints, same relief.
${isIndoor(zone) ? `Every part of the room that carries the new ${TRADE[zone].what} in image ${n} carries it in image 1 too. A pattern keeps the same size, compared with the doors.` : `Every part of the house that carries the new ${TRADE[zone].what} in image ${n} carries it in image 1 too, side wings and returns included, even where the old surface looks different.`}
Take nothing else from image ${n}: framing, camera position, light and shadows come from image 1.${corrections.length ? `\nCorrections the client asked for, in French, already applied in image ${n}: ${corrections.map(quote).join(' ')}` : ''}`

/** `like` : le rendu à reprendre à l'identique, avec les corrections déjà demandées dessus. */
export const renderPrompt = (p: Project, view: View, m: Material, zone: Zone, variant: number, samples: number, masked: boolean, like?: { corrections: string[] }) => `Call the image_gen tool exactly once, as an edit of image 1. Then answer with the requested JSON.

Image 1: photo of the ${isIndoor(zone) ? `room to edit (${quote(view.name)})` : `building to edit (facade ${quote(view.name)})`}.${masked ? `\n${maskRole(2)}` : ''}
${samplesRole(masked ? 3 : 2, samples, m, zone)}${like ? likeRole((masked ? 3 : 2) + samples, zone, like.corrections) : ''}

Task: show this ${isIndoor(zone) ? 'room' : 'building'} once the new ${TRADE[zone].what} is in place, as a realistic photograph ${isIndoor(zone) ? 'a decorator' : 'an engineering office'} can discuss with its client.

${wishes(p, view, m, samples, isIndoor(zone))}

Defaults, unless the instructions above say otherwise:
- Area: ${masked ? 'exactly the white area of the mask, all of it.' : TRADE[zone].area}
${TRADE[zone].rules.map((r) => `- ${r}`).join('\n')}

This version: ${like ? `exactly the ${TRADE[zone].what} of image ${(masked ? 3 : 2) + samples}. Where it differs from a reference photo, image ${(masked ? 3 : 2) + samples} wins.` : VARIANTS[variant].prompt}

${lockOf(zone)}`

/** Quand un endroit est marqué, les images envoyées en sont des gros plans. */
const CLOSE = ' All images of the house are the same close-up, cut out of a wider photo: keep this exact framing.'

export const correctionPrompt = (view: View, m: Material, zone: Zone, correction: string, samples: number, area: boolean) => `Call the image_gen tool exactly once, as an edit of image 1. Then answer with the requested JSON.

Image 1: current visualisation of the ${isIndoor(zone) ? 'room' : 'facade'} ${quote(view.name)} with a new ${TRADE[zone].what}. This is the image to correct.
Image 2: the original photo of the same ${isIndoor(zone) ? 'room' : 'facade'}, before works. Use it to restore anything that must go back to its original state.${area ? `${CLOSE}\n${maskRole(3)}` : ''}
${samplesRole(area ? 4 : 3, samples, m, zone)}

Task: apply only this correction requested by the client, in French, and change nothing else:
${quote(correction)}

${lockOf(zone)}`

/** Avant une retouche : où est ce dont parle la phrase ? Une photo de façade montre souvent plusieurs volets ou portes. */
export const LOCATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['candidats', 'choix', 'partout', 'cadres'],
  properties: {
    candidats: { type: 'array', items: { type: 'string' }, description: 'Chaque chose de la photo que la demande pourrait désigner : ce que c’est, où, et son état actuel (ouvert, fermé…).' },
    choix: { type: 'string', description: 'In English, the thing concerned, so that nobody can mistake it for another: what it is, colour, state, and where it is relative to its neighbours.' },
    partout: { type: 'boolean', description: 'Vrai si la demande concerne toute l’image, ou presque : ciel, lumière, saison.' },
    cadres: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['gauche', 'haut', 'droite', 'bas'],
        properties: Object.fromEntries(['gauche', 'haut', 'droite', 'bas'].map((k) => [k, { type: 'integer', description: 'De 0 à 1000, en proportion de l’image.' }])),
      },
    },
  },
}

export const locatePrompt = (request: string, inside?: boolean) => `Tu reçois la photo ${inside ? "d'une pièce de la maison" : "d'une maison"} et la demande de retouche de son propriétaire :
${quote(request)}

Trouve ce que cette demande désigne sur la photo. N'exécute pas la demande, n'utilise aucun outil.
- Liste d'abord les candidats, avec leur état actuel. Seul convient ce que la demande peut vraiment changer : on n'ouvre que ce qui est fermé, on ne ferme que ce qui est ouvert.
- Tout compte dans la phrase : la position, la comparaison avec une autre fenêtre, le mot employé. Un « volet » est souvent un volet roulant : un panneau uni, souvent blanc, qui bouche une fenêtre. La porte en bois d'un grenier n'est pas un volet s'il existe un vrai volet fermé.
${inside ? '' : `- « En haut à droite » se comprend d'abord parmi les fenêtres comparables du même étage de l'habitation, pas dans l'image entière.
`}- cadres : un cadre serré autour de chaque chose à changer, avec son ombre s'il faut l'enlever, et avec la place qu'elle prendra si elle bouge (un volet battant se rabat sur le mur, à côté). S'il faut ajouter quelque chose, le cadre montre où. Plusieurs cadres si la demande vise plusieurs choses. Liste vide si elle concerne toute l'image ou si rien ne correspond.
Réponds uniquement avec le JSON demandé.`

export const RETOUCH_SCHEMA = labelSchema("Toujours 'ok'.")

/** `what` : ce que la demande désigne, trouvé juste avant sur la photo entière. */
export const retouchPrompt = (request: string, area: boolean, what?: string, inside?: boolean) => `Call the image_gen tool exactly once, as an edit of image 1. Then answer with the JSON {"libelle":"ok"}.

Image 1: photo of ${inside ? 'a room' : 'a house'}.${area ? `${CLOSE}\n${maskRole(2)}` : ''}

Task: apply only this change requested by the owner, in French, and nothing else:
${quote(request)}${what ? `\nWhat this request is about, already identified on the whole photo: ${quote(what)} Change this one, and leave every similar thing around it as it is.` : ''}

- When something is removed, rebuild what was hidden behind it from what is visible around it: same material, same perspective, same light. Remove its shadow and reflection too.
- When something is opened, closed or moved, keep the same model, colour and size, and make the change plain to see.
${inside ? '' : `- A shutter may be a roller shutter: a plain panel, often white, that fills the window opening. Opened, the panel is entirely gone (rolled up into its box) and the window behind it appears: frame, glass, dark room, as in the other windows of the house. A hinged shutter, once opened, lies flat against the wall beside the window.
`}- The result must look like an untouched photograph taken from the same spot at the same moment.
Keep everything else strictly unchanged, pixel for pixel: camera position, framing and aspect ratio, ${inside ? 'room, walls, furniture' : 'building'}, materials, colours, plants, objects, ${inside ? 'view through the windows' : 'sky'}, light and shadows. No text, no border.`

/** Un élément à intégrer à sa place exacte. L'image 2 montre déjà cette place, avec le modèle s'il est détouré. */
export const elementPrompt = (view: View, e: Placement, m: Material, precisions: string, pasted: boolean, samples: number) => `Call the image_gen tool exactly once, as an edit of image 1. Then answer with the JSON {"libelle":"ok"}.

Pass everything below to image_gen word for word, without summarising: every rule matters.

Image 1: photo of a house (facade ${quote(view.name)}), before works.
Image 2: the same photo, same framing, with ${pasted
  ? 'a rough collage of the new element. It gives the exact model, place, size and perspective. Its flat light and cut-out edges are not realistic: never reproduce those.'
  : 'a flat magenta shape. It gives the exact place, size and perspective of the new element. No magenta may remain in the result.'}
${samples ? `${samples > 1 ? `Images 3 to ${samples + 2}: reference photos` : 'Image 3: reference photo'} of the new element. They may show another house: take ONLY the element from them (model, colour, panels, glazing, hardware) and ignore everything else. The owner calls it ${quote(m.name)}: this only tells which object to look at. Its model and colour are those of the photos, even if this name says otherwise.` : `The new element is ${quote(m.name)}.`}

Task: show this house once ${samples ? 'this element' : quote(m.name)} has been installed there by a skilled mason, as an untouched photograph taken from the same spot at the same moment.
- The outer frame of the element fills exactly the ${pasted ? 'collage' : 'magenta shape'}: same four corners, not bigger, not smaller, not shifted.
- Real size: ${e.w.toFixed(2)} m wide and ${e.h.toFixed(2)} m high. Panels, boards, glazing and hardware have the matching realistic scale.${m.notes.trim() ? `\n- About this element, in French: ${quote(m.notes)}` : ''}
${e.surround
  ? '- Around it, in the existing wall, build the surround a mason would build here: lintel on top and jambs on both sides, about 20 cm wide, and a sill if the element does not reach the ground. Same dressed stone, colour, tooling and joints as the surrounds of the other openings of this house. Beyond this narrow band, the wall stays exactly as it is, stone for stone.'
  : '- No masonry surround: the existing wall or roof covering meets the frame directly, cleanly cut, with discreet flashing on a roof.'}
- Depth: the element sits back in the thickness of the wall like the other openings, with visible reveals and the shadow cast by the lintel, consistent with the sun of image 1. On a roof, it lies in the plane of the slope.
- If it reaches the ground, it stands on a clean threshold and the existing ground runs up to it.
- What stands in front of it and would block it (plants, pots, objects) is removed with its shadow, and what was behind is rebuilt. If it replaces an older opening, no trace of the older one remains.${precisions.trim() ? `\n- Request from the client, in French, which wins over the rules above: ${quote(precisions)}` : ''}

Keep everything else strictly unchanged, pixel for pixel: camera position, framing and aspect ratio, building, materials, colours, other openings, plants, objects, vehicles, sky, light and shadows. No text, no border, no people.`

const POINT = {
  type: 'object',
  additionalProperties: false,
  required: ['x', 'y'],
  properties: Object.fromEntries(['x', 'y'].map((k) => [k, { type: 'integer', description: 'De 0 à 1000, en proportion de l’image.' }])),
}
/** Avant de reprendre des matériaux posés bâtiment par bâtiment : quel toit, quel mur est lequel ? */
export const MATCH_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reperes', 'paires'],
  properties: {
    reperes: { type: 'array', items: { type: 'string' }, description: "D'abord : chaque bâtiment, ce qui permet de le reconnaître (hauteur, ouvertures, cheminées, lucarnes, matière), et ses numéros sur chaque photo." },
    paires: {
      type: 'array',
      description: 'Une ligne par numéro de la photo 1.',
      items: { type: 'object', additionalProperties: false, required: ['photo1', 'photo2'], properties: { photo1: { type: 'integer' }, photo2: { type: 'integer', description: "0 si la photo 2 ne montre pas ce bâtiment, ou en cas de doute." } } },
    },
  },
}
/** Les murs d'une pièce ne se reconnaissent pas comme des bâtiments : c'est ce qui est posé contre eux qui les distingue. */
const matchRoomPrompt = (here: number[], there: number[]) => `Tu reçois deux photos de la même pièce, prises de deux endroits différents. N'utilise aucun outil.
Sur chaque photo, des murs sont entourés en magenta et portent un numéro blanc sur un rond noir. Les numéros ne se correspondent pas d'une photo à l'autre : ${here.join(', ')} sur la photo 1 ; ${there.join(', ')} sur la photo 2.
Pour chaque numéro de la photo 1, donne le numéro de la photo 2 qui est sur le même mur.
- Reconnais d'abord chaque mur : sa porte, ses fenêtres, sa cheminée, les meubles et les cadres posés contre lui, et les murs qui le touchent. Attention : vu de l'autre bout de la pièce, l'ordre de gauche à droite s'inverse.
- Plusieurs numéros de la photo 1 peuvent avoir la même réponse : un meuble peut couper un mur en deux.
- Réponds 0 si ce mur ne se voit pas sur la photo 2, ou en cas de doute.
Réponds uniquement avec le JSON demandé.`
/** `what` : « Murs », « Toiture ». Aucun numéro n'est sur les deux photos : le modèle associerait les mêmes. */
export const matchPrompt = (kinds: { what: string; here: number[]; there: number[] }[], inside?: boolean) => inside ? matchRoomPrompt(kinds.flatMap((k) => k.here), kinds.flatMap((k) => k.there)) : `Tu reçois deux photos de la même propriété, prises de deux endroits différents. N'utilise aucun outil.
Sur chaque photo, des parties de la maison sont entourées en magenta et portent un numéro blanc sur un rond noir. Les numéros ne se correspondent pas d'une photo à l'autre.
${kinds.map((k) => `- ${k.what} : numéros ${k.here.join(', ')} sur la photo 1 ; numéros ${k.there.join(', ')} sur la photo 2.`).join('\n')}
Pour chaque numéro de la photo 1, donne le numéro de la photo 2 qui est sur le même bâtiment.
- Reconnais d'abord chaque bâtiment : hauteur, largeur, ouvertures, cheminées, lucarnes, matière, ce qui le touche de chaque côté. Attention : vu de l'autre côté de la maison, l'ordre de gauche à droite s'inverse.
- Un toit a deux versants : celui de la photo 1 et celui de la photo 2 comptent pour le même toit s'ils couvrent le même bâtiment.
- Plusieurs numéros de la photo 1 peuvent avoir la même réponse.
- Réponds 0 si ce bâtiment ne se voit pas sur la photo 2, ou en cas de doute.
Réponds uniquement avec le JSON demandé.`

/** Avant de reporter les choix de la maquette 3D : quel bâtiment montre chaque mur et chaque toit de la photo ? */
export const BUILDING_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reperes', 'batiments'],
  properties: {
    reperes: { type: 'array', items: { type: 'string' }, description: "D'abord : d'où la photo est prise par rapport à la maquette, puis chaque bâtiment qu'on y voit et ce qui permet de le reconnaître (hauteur, cheminées, lucarnes, portes, angles)." },
    batiments: {
      type: 'array',
      description: 'Une ligne par numéro de la photo.',
      items: { type: 'object', additionalProperties: false, required: ['numero', 'lettre'], properties: { numero: { type: 'integer' }, lettre: { type: 'string', description: "La lettre du bâtiment, ou « ? » s'il n'est pas dans la maquette, ou en cas de doute." } } },
    },
  },
}
export const buildingPrompt = (parts: { letter: string; name: string }[], walls: number[], roofs: number[], guides: number) => `Tu reçois la photo d'une propriété, puis ${guides > 1 ? `${guides} vues` : 'une vue'} de sa maquette 3D. N'utilise aucun outil.
Image 1 : la photo. Des parties y sont entourées en magenta et portent un numéro blanc sur un rond noir.
Image 2 : la maquette vue d'en haut, depuis la route.${guides > 1 ? ' Image 3 : la maquette vue du ciel, la route en bas.' : ''} Chaque bâtiment y porte une lettre sur un rond jaune. La maquette est simplifiée : les volumes, les portes et les fenêtres sont à leur place, les plantes et les couleurs ne le sont pas.
${parts.map((x) => `- ${x.letter} : ${x.name}`).join('\n')}
${[walls.length && `Murs de la photo : ${walls.join(', ')}.`, roofs.length && `Toits de la photo : ${roofs.join(', ')}.`].filter(Boolean).join(' ')}

Pour chaque numéro, donne la lettre du bâtiment auquel appartient ce mur ou ce toit.
- Trouve d'abord d'où la photo est prise : quels bâtiments se touchent, lesquels se font face, de quel côté est la route. Vu de l'autre côté, la gauche et la droite s'inversent.
- Compare les hauteurs, les cheminées, les lucarnes, le nombre et la place des portes et des fenêtres.
- Un toit et le mur qu'il couvre sont du même bâtiment. Plusieurs numéros peuvent avoir la même lettre.
- Réponds « ? » si ce mur ou ce toit n'est pas dans la maquette, ou en cas de doute.
Réponds uniquement avec le JSON demandé.`

export const CORNERS = ['haut_gauche', 'haut_droit', 'bas_droit', 'bas_gauche'] as const
/** Avant de reprendre un élément sur une autre photo : où est ce même endroit du mur ? */
export const PLACE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['reperes', 'visible', ...CORNERS],
  properties: {
    reperes: { type: 'array', items: { type: 'string' }, description: 'Les repères communs aux deux photos sur ce mur (porte, fenêtre, angle, gouttière), et leur position sur la photo 1.' },
    visible: { type: 'boolean' },
    ...Object.fromEntries(CORNERS.map((k) => [k, POINT])),
  },
}
export const placePrompt = (e: Placement) => `Tu reçois deux photos de la même maison, prises de deux endroits différents. N'utilise aucun outil.
Photo 2 : le cadre magenta entoure un élément qui vient d'être ajouté (${quote(e.name)}, ${e.w.toFixed(2)} m de large, ${e.h.toFixed(2)} m de haut).
Photo 1 : la maison avant cet ajout. Trouve exactement le même endroit de la même maison.
- Reconnais d'abord le mur ou le pan de toit, et ses repères : portes, fenêtres, angles, gouttière, sol. Compare les distances entre l'élément et ces repères sur la photo 2, et reporte-les sur la photo 1, avec la perspective et l'échelle de la photo 1. Attention : vu d'un autre angle, l'ordre et les écarts peuvent changer.
- Donne les quatre coins de l'élément sur la photo 1. Sur un mur, ses côtés sont d'aplomb, et le bas est à la même hauteur du sol que sur la photo 2.
- visible : faux si cet endroit est hors du cadre, ou caché derrière un autre bâtiment.
Réponds uniquement avec le JSON demandé.`
