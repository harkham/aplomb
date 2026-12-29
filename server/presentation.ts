import { readFileSync } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'
import { placeName, todayOf, ZONE_INFO, type Picture, type Project } from '../shared/types.ts'
import { budgetOf, ESTIMATE, today, type Sheet, type Whole } from './export.ts'
import { settings } from './settings.ts'
import { filePath } from './store.ts'

const ICON = `data:image/svg+xml;base64,${readFileSync(new URL('../web/public/favicon.svg', import.meta.url), 'base64')}`
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

/** Une image de la page, réduite à ce qu'un écran en montre. */
export interface Shot {
  key: string
  side: number
  make: () => Promise<string | Buffer>
}
export const shrink = async ({ side, make }: Shot, quality = 80) =>
  sharp(await make()).resize(side, side, { fit: 'inside', withoutEnlargement: true }).jpeg({ quality, mozjpeg: true }).toBuffer()

/** Les polices de l'interface, incluses dans le fichier : il doit s'afficher pareil sans connexion. */
const fontFace = async (family: string, pack: string, weight: number) => {
  const file = path.join(import.meta.dirname, `../node_modules/@fontsource/${pack}/files/${pack}-latin-${weight}-normal.woff2`)
  return `@font-face{font-family:${family};font-weight:${weight};src:url(data:font/woff2;base64,${(await fs.readFile(file)).toString('base64')}) format('woff2')}`
}
/** Le plomb du logo (web/src/Logo.tsx), qui pend sous l'image. */
const PLUMB = '<svg viewBox="25 33.5 14 28" width="28" height="56" aria-hidden="true"><path d="M31.25 33.5h1.5V44h-1.5zM30 43.5h4v3L36.9 48.3v4.2L32 61l-4.9-8.5v-4.2L30 46.5z"/></svg>'

/** Plusieurs façades d'un même projet, sur lesquelles on donne un seul avis. */
export interface Group {
  id: string
  /** Absent : une version seule, qui porte déjà son nom. */
  whole?: Whole
  sheets: Sheet[]
}
/** La page en ligne : les images y ont une adresse, et on peut y laisser un avis. */
export interface Live {
  url: (shot: Shot) => string
  /** Autorise le seul script de la page (Content-Security-Policy). */
  nonce: string
  /** Où envoyer un avis. */
  action: string
}

/** Une page web en un seul fichier, à envoyer au client : elle s'ouvre partout, sans installation ni connexion. */
export const buildPresentation = (p: Project, sheets: Sheet[], figures: boolean, whole?: Whole) =>
  page(p, whole ? [{ id: '', whole, sheets }] : sheets.map((s) => ({ id: '', sheets: [s] })), figures)

export async function page(p: Project, groups: Group[], figures: boolean, live?: Live): Promise<string> {
  const { company } = settings()
  const fonts = await Promise.all([fontFace('Titre', 'national-park', 600), fontFace('Texte', 'atkinson-hyperlegible-next', 400), fontFace('Texte', 'atkinson-hyperlegible-next', 600)])
  const sheets = groups.flatMap((g) => g.sheets)
  // Dans un fichier seul, les images sont écrites dedans. Une même photo ne l'est qu'une fois.
  const source = async (shot: Shot) => (live ? live.url(shot) : `data:image/jpeg;base64,${(await shrink(shot)).toString('base64')}`)
  const stored = (pic: Picture, side: number): Shot => ({ key: pic.id, side, make: async () => filePath(p.id, pic.file) })
  const befores = new Map<string, string>()
  const samples = new Map<string, string>()
  for (const s of sheets) {
    const before = todayOf(s.base)
    if (!befores.has(before.id)) befores.set(before.id, await source(stored(before, 1600)))
    for (const x of s.items) if (x.photo && !samples.has(x.id)) samples.set(x.id, await source(stored(x.photo, 240)))
  }

  const facade = async (s: Sheet, title: string, i: number) => {
    const total = figures ? budgetOf(s.items) : ''
    const items = s.items.map((x) => {
      const known = [x.size, figures && x.figures].filter(Boolean).join(', ')
      const sample = samples.get(x.id)
      return `<li>${sample || x.color ? `<span class="look">${sample ? `<img src="${sample}" alt="" loading="lazy">` : ''}${x.color ? `<u style="background:${x.color}"></u>` : ''}</span>` : ''}<p><small><b style="background:${ZONE_INFO[x.zone].color}"></b>${esc(placeName(x))}</small><strong>${esc(x.name)}</strong>${known ? `<span>${esc(known)}</span>` : ''}</p></li>`
    })
    const mail = !live && company.email && `mailto:${encodeURIComponent(company.email).replace('%40', '@')}?subject=${encodeURIComponent(`${p.name} : je choisis « ${s.name} »`)}&body=${encodeURIComponent(`Bonjour,\n\nPour « ${s.view.name} », je préfère la version « ${s.name} ».\n\n`)}`
    const where = title === s.view.name ? '' : `<p class="where">${esc(s.view.name)}</p>`
    return `<h${where ? 2 : 3}>${esc(title)}</h${where ? 2 : 3}>${where}
<div class="ab" style="--r:${s.base.width / s.base.height}"><img src="${await source({ key: s.key, side: 1600, make: s.image })}" alt="Projet" loading="lazy"><img class="b" data-base="${todayOf(s.base).id}" alt="Aujourd'hui" loading="lazy"><i style="opacity:0">Aujourd'hui</i><i class="r">Projet</i><hr>${PLUMB}<input type="range" min="0" max="100" value="0" aria-label="Comparer aujourd'hui et le projet, image ${i + 1}"></div>
<ul>${items.join('')}</ul>
${total ? `<p class="total">Budget indicatif : ${esc(total[0].toLowerCase() + total.slice(1))}</p>` : ''}
${mail ? `<a class="pick" href="${esc(mail)}">Je préfère cette version</a>` : ''}`
  }

  const sections: string[] = []
  let n = 0
  for (const g of groups) {
    const parts: string[] = []
    for (const s of g.sheets) parts.push(await facade(s, g.whole ? s.view.name : s.name, n++))
    const total = g.whole && figures ? budgetOf(g.whole.costs) : ''
    sections.push(`<section${g.id ? ` id="${g.id}"` : ''}>
${g.whole ? `<div class="project"><h2>${esc(g.whole.name)}</h2>${total ? `<p class="total">Budget pour toutes les façades : ${esc(total[0].toLowerCase() + total.slice(1))}</p>` : ''}</div>` : ''}
${parts.join('\n')}
${live ? opinion(g, live.action) : ''}
</section>`)
  }
  const measured = figures && sheets.some((s) => s.items.some((x) => x.area || x.cost))
  return `<!doctype html>
<html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><link rel="icon" href="${ICON}"><title>${esc(p.name)}</title>
<style>
${fonts.join('\n')}
*{box-sizing:border-box}body{margin:0;background:#dfe5e7;color:#202c35;font:400 17px/1.5 Texte,system-ui,sans-serif}
header>div,main,footer{max-width:1100px;margin:0 auto;padding:28px 20px}header{background:#202c35;color:#fff}header>div{display:grid;gap:4px}
header img{max-height:72px;max-width:240px;margin-bottom:14px;padding:8px;border-radius:3px;background:#fff}
h1,h2,h3{margin:0;font-family:Titre,system-ui,sans-serif;font-weight:600;text-wrap:balance}h1{font-size:clamp(28px,5vw,42px);line-height:1.1}h2{font-size:25px;line-height:1.2}h3{font-size:20px;line-height:1.2}p{margin:0}.where,small,footer{color:#51616b}
main{display:grid;gap:28px}section{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;padding:20px;background:#f8fafa;border-radius:6px}.where{margin-top:-10px}.who{white-space:pre-line}strong{font-weight:600}
.project{display:grid;gap:6px;margin:-20px -20px 8px;padding:18px 20px;border-radius:6px 6px 0 0;background:#1b588f;color:#fff}.project h2{font-size:30px}
.ab{--x:0%;position:relative;aspect-ratio:var(--r);margin-bottom:58px;touch-action:pan-y}.ab img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;border-radius:3px}
.ab .b{clip-path:inset(0 calc(100% - var(--x)) 0 0)}
.ab i{position:absolute;top:0;left:0;padding:6px 32px 7px 14px;border-radius:3px 0 0;background:#202c35;color:#fff;font:600 15px/1.5 Texte,system-ui;clip-path:polygon(0 0,100% 0,calc(100% - 18px) 100%,0 100%);transition:opacity .15s}
.ab .r{left:auto;right:0;padding:6px 14px 7px 32px;border-radius:0 3px 0 0;background:#1b588f;clip-path:polygon(0 0,100% 0,100% 100%,18px 100%)}
.ab hr{position:absolute;top:0;bottom:0;left:var(--x);width:3px;margin:0 0 0 -1.5px;border:0;background:#e3b23c;box-shadow:0 0 0 1px #202c358c}.ab svg{position:absolute;top:100%;left:var(--x);margin-left:-14px;fill:#e3b23c}
.ab input{position:absolute;inset:0 0 -58px;width:100%;height:calc(100% + 58px);margin:0;opacity:0;cursor:ew-resize;touch-action:pan-y}.ab:focus-within{outline:3px solid #1b588f;outline-offset:2px}
ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:14px;margin:0;padding:0;list-style:none}li{display:flex;gap:12px}.look{flex:none;position:relative;width:72px;height:72px}li img,.look u:only-child{width:100%;height:100%;object-fit:cover;border-radius:3px}.look u{position:absolute;right:0;bottom:0;width:44%;height:44%;border:2px solid #fff;border-radius:3px}li p{display:grid;align-content:start;line-height:1.35}li p span{font-size:15px}
small b{display:inline-block;width:12px;height:10px;margin:0 9px 0 3px;border-radius:2px;transform:skewX(-27.5deg)}
.total{font-weight:600;font-size:19px}.pick,button{justify-self:start;padding:11px 18px;border:2px solid #1b588f;border-radius:6px;background:#1b588f;color:#fff;font:600 17px/1.3 Texte,system-ui;text-decoration:none;cursor:pointer}footer{font-size:14px;padding-top:0}
form{display:grid;gap:12px;margin-top:14px;padding-top:18px;border-top:1px solid #b6c1c6}form label{display:grid;gap:4px;max-width:640px;font-weight:600}form input,form textarea{padding:10px 12px;border:1.5px solid #51616b;border-radius:6px;background:#fff;color:inherit;font:400 17px/1.4 Texte,system-ui}form div{display:flex;flex-wrap:wrap;gap:10px}form .other{background:none;color:#1b588f}:focus-visible{outline:3px solid #e3b23c;outline-offset:2px}.sent{padding:14px 16px;border-left:4px solid #e3b23c;background:#fff;font-weight:600}
@media(max-width:600px){main{padding-inline:12px}section{padding:14px}.project{margin:-14px -14px 6px;padding:14px}}
</style></head><body>
<header><div>${company.logo ? `<img src="${esc(company.logo)}" alt="">` : ''}<h1>${esc(p.name)}</h1><p>${company.name ? `${esc(company.name)}, ` : ''}${today()}</p>${company.contact ? `<p class="who">${esc(company.contact)}</p>` : ''}<p>Sur chaque image, tirez le trait jaune vers la droite pour revoir la maison d'aujourd'hui.${live ? ' Dites ensuite ce que vous en pensez.' : ''}</p></div></header>
<main>${sections.join('\n')}</main>
<footer>Images de synthèse à valeur indicative. Teintes, textures et dimensions à valider sur échantillon et sur place.${measured ? ` ${ESTIMATE}` : ''}</footer>
<script${live ? ` nonce="${live.nonce}"` : ''}>
const before=${JSON.stringify(Object.fromEntries(befores))}
for(const i of document.querySelectorAll('[data-base]'))i.src=before[i.dataset.base]
for(const i of document.querySelectorAll('.ab input'))i.oninput=()=>{const a=i.parentNode,[l,r]=a.querySelectorAll('i');a.style.setProperty('--x',i.value+'%');l.style.opacity=+(i.value>14);r.style.opacity=+(i.value<86)}
${live ? OPINION : ''}</script></body></html>`
}

const opinion = (g: Group, action: string) => `<form method="post" action="${esc(action)}">
<input type="hidden" name="about" value="${esc(g.id)}">
<label>Votre prénom<input name="name" required maxlength="60" autocomplete="given-name"></label>
<label>Votre avis<textarea name="text" rows="3" maxlength="500" placeholder="Ce qui vous plaît, ce que vous changeriez"></textarea></label>
<div><button name="liked" value="1">C'est mon préféré</button><button class="other" name="liked" value="">Envoyer mon avis</button></div>
</form>`

/** Envoie l'avis sans quitter la page. Sans JavaScript, le formulaire marche quand même. */
const OPINION = `for(const f of document.querySelectorAll('form'))f.onsubmit=async e=>{e.preventDefault()
const d=new FormData(f,e.submitter),say=t=>{let s=f.querySelector('.sent');if(!s){s=document.createElement('p');s.className='sent';s.setAttribute('role','status');f.append(s)}s.textContent=t}
const r=await fetch(f.action,{method:'POST',body:new URLSearchParams(d),headers:{Accept:'application/json'}}).catch(()=>null)
const j=r&&await r.json().catch(()=>null)
if(r&&r.ok){f.text.value='';for(const x of document.querySelectorAll('[name=name]'))if(!x.value)x.value=d.get('name');say('Merci '+d.get('name')+', votre avis est envoyé.')}else say(j&&j.error||"L'avis n'est pas parti. Vérifiez votre connexion et réessayez.")}
`
