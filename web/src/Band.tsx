import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent, type ReactNode } from 'react'
import { ZONE_INFO, type SideSummary } from '../../shared/types.ts'
import { PLUMB } from './Logo.tsx'

/** Une photo de la bande. Le serveur en donne deux tailles, les images d'exemple n'en ont qu'une. */
export interface Tile extends SideSummary {
  href?: string
  example?: boolean
}

const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches
const clamp = (x: number) => Math.min(1, Math.max(0, x))

/** La même photo, aujourd'hui et après : le fil passe à `--x`, aujourd'hui est à sa gauche. */
export function Duo({ tile: { today, project, thumb, ratio, name, example }, sizes, eager, children }: { tile: Tile; sizes: string; eager?: boolean; children?: ReactNode }) {
  const shot = (url: string) => (example ? { src: url } : { src: `${url}&moyen=1`, srcSet: `${url}&mini=1 640w, ${url}&moyen=1 1200w`, sizes })
  const more = { loading: eager ? 'eager' : 'lazy', draggable: false } as const
  return (
    <span className={project ? 'duo changed' : 'duo'} style={{ '--ratio': ratio, backgroundImage: `url("${thumb}")` } as CSSProperties}>
      {project && <img className="project" {...shot(project)} {...more} alt={`Projet${name && ` : ${name}`}`} />}
      <img className="today" {...shot(today)} {...more} alt={project ? "Aujourd'hui" : name} />
      {children}
    </span>
  )
}

/**
 * Tous les côtés de la maison sur une seule bande, et un seul fil à plomb en travers, comme dans le logo :
 * à sa gauche la maison aujourd'hui, à sa droite le projet. Une photo change donc en passant dessous,
 * que l'on tire le fil ou que l'on fasse défiler la bande.
 */
export function Band({ tiles, label, children }: { tiles: Tile[]; label: string; children?: ReactNode }) {
  const band = useRef<HTMLDivElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const bob = useRef<SVGSVGElement>(null)
  /** Place du fil, en part de la largeur de la bande. */
  const at = useRef(1)
  const [shown, setShown] = useState(100)
  const [more, setMore] = useState({ back: false, forth: false })
  /** Tant qu'on n'a pas touché au fil, il revient au milieu de la première photo quand la fenêtre change de taille. */
  const touched = useRef(false)
  const gliding = useRef(0)
  const grab = useRef<{ x: number; moved: boolean } | null>(null)
  const changed = tiles.some((t) => t.project)

  const place = () => {
    const { left, width } = band.current!.getBoundingClientRect()
    const x = at.current * width
    const duos = [...list.current!.querySelectorAll<HTMLElement>('.duo')]
    // Tout mesurer avant de rien changer : sinon la page se recalcule à chaque photo.
    const starts = duos.map((d) => d.getBoundingClientRect().left)
    band.current!.style.setProperty('--fil', `${x}px`)
    duos.forEach((d, i) => d.style.setProperty('--x', `${left + x - starts[i]}px`))
  }
  const put = (x: number) => {
    const before = at.current
    at.current = clamp(x)
    // Le plomb traîne un peu derrière la main, puis revient à la verticale.
    const swing = (at.current - before) * band.current!.clientWidth * 1.6
    bob.current?.style.setProperty('--swing', `${Math.max(-22, Math.min(22, swing))}deg`)
    place()
  }
  const settle = () => {
    bob.current?.style.setProperty('--swing', '0deg')
    setShown(Math.round(at.current * 100))
  }
  /** Le milieu de la première photo : on y voit d'un coup d'œil la même maison avant et après. */
  const home = () => {
    const [a, b] = [band.current!, list.current!.querySelector('.duo')!].map((el) => el.getBoundingClientRect())
    return Math.min(0.5, (b.left + b.width / 2 - a.left) / a.width)
  }
  const glide = (to: number) => {
    const from = at.current
    const start = performance.now()
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / 1500)
      put(from + (to - from) * (1 - (1 - t) ** 3))
      if (t < 1) gliding.current = requestAnimationFrame(step)
      else {
        gliding.current = 0
        settle()
      }
    }
    cancelAnimationFrame(gliding.current)
    gliding.current = requestAnimationFrame(step)
  }
  const look = () => {
    const { scrollLeft, scrollWidth, clientWidth } = list.current!
    const next = { back: scrollLeft > 8, forth: scrollLeft < scrollWidth - clientWidth - 8 }
    setMore((old) => (old.back === next.back && old.forth === next.forth ? old : next))
  }

  useLayoutEffect(() => { place(); look() }, [tiles])
  // La maison d'abord telle qu'elle est. Le fil la traverse une fois le projet chargé : jamais sur une image vide.
  useEffect(() => {
    if (!changed || touched.current) return
    let left = false
    const images = [...list.current!.querySelectorAll('img')].slice(0, 4).map((i) => i.decode().catch(() => {}))
    Promise.race([Promise.all(images), new Promise((r) => setTimeout(r, 4000))]).then(() => {
      if (left || touched.current) return
      if (!calm()) return glide(home())
      put(home())
      settle()
    })
    return () => { left = true; cancelAnimationFrame(gliding.current); gliding.current = 0 }
  }, [changed])
  useEffect(() => {
    const seen = new ResizeObserver(() => {
      if (!touched.current && at.current < 1 && !gliding.current) at.current = home()
      place()
      look()
    })
    seen.observe(band.current!)
    return () => seen.disconnect()
  }, [])

  const take = () => { touched.current = true; cancelAnimationFrame(gliding.current); gliding.current = 0 }
  const down = (e: PointerEvent) => {
    if (e.button || !changed) return
    const thread = (e.target as Element).closest('.fil')
    // Au doigt, on fait défiler la bande : le fil s'attrape par ses étiquettes. À la souris, il suit aussi un glissé sur la photo.
    if (!thread && (e.pointerType !== 'mouse' || !(e.target as Element).closest('.duo'))) return
    grab.current = { x: e.clientX, moved: false }
  }
  const drag = (e: PointerEvent) => {
    const g = grab.current
    if (!g || (!g.moved && Math.abs(e.clientX - g.x) < 5)) return
    if (!g.moved) {
      g.moved = true
      take()
      band.current!.setPointerCapture(e.pointerId)
    }
    const { left, width } = band.current!.getBoundingClientRect()
    put((e.clientX - left) / width)
  }
  const up = () => {
    if (grab.current?.moved) settle()
    // Le clic arrive juste après : il ne doit pas ouvrir la photo sur laquelle on vient de glisser.
    setTimeout(() => { grab.current = null })
  }
  const click = (e: MouseEvent) => {
    if (!grab.current?.moved) return
    e.preventDefault()
    e.stopPropagation()
  }
  const keys = (e: KeyboardEvent) => {
    const to = { ArrowLeft: at.current - 0.05, ArrowRight: at.current + 0.05, Home: 0, End: 1 }[e.key]
    if (to === undefined) return
    e.preventDefault()
    take()
    put(to)
    settle()
  }
  /** Photo par photo : elles n'ont pas toutes la même largeur. */
  const slide = (way: 1 | -1) => {
    const ul = list.current!
    const edge = parseFloat(getComputedStyle(ul).paddingLeft)
    const stops = [...ul.children].map((li) => (li as HTMLElement).offsetLeft - edge)
    const to = way > 0 ? stops.find((x) => x > ul.scrollLeft + 8) : stops.findLast((x) => x < ul.scrollLeft - 8)
    ul.scrollTo({ left: to ?? 0, behavior: calm() ? 'auto' : 'smooth' })
  }

  return (
    <div className="strip-photos" ref={band} onPointerDown={down} onPointerMove={drag} onPointerUp={up} onPointerCancel={up} onClickCapture={click}>
      <ul ref={list} aria-label={label} onScroll={() => { place(); look() }}>
        {tiles.map((t, i) => (
          <li key={t.root}>
            <Side tile={t} eager={i < 3} />
          </li>
        ))}
        {children && <li>{children}</li>}
      </ul>
      {changed && (
        <div
          className="fil" role="slider" tabIndex={0} aria-label="Comparer aujourd'hui et le projet" title="Tirez le fil pour comparer"
          aria-valuemin={0} aria-valuemax={100} aria-valuenow={shown} aria-valuetext={`${shown} % aujourd'hui`} onKeyDown={keys}
        >
          <span>Aujourd'hui</span><span>Projet</span>
          <svg ref={bob} viewBox="25 33.5 14 28" width="28" height="56" aria-hidden="true">{PLUMB}</svg>
        </div>
      )}
      {more.back && <button type="button" className="band-arrow back" onClick={() => slide(-1)} aria-label="Photos précédentes">{CHEVRON}</button>}
      {more.forth && <button type="button" className="band-arrow" onClick={() => slide(1)} aria-label="Photos suivantes">{CHEVRON}</button>}
    </div>
  )
}

const CHEVRON = <svg viewBox="0 0 20 20" width="22" height="22" aria-hidden="true"><path d="M7.500 4l6 6-6 6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>

function Side({ tile, eager }: { tile: Tile; eager: boolean }) {
  const inside = (
    <>
      <Duo tile={tile} eager={eager} sizes="(max-width: 860px) 84vw, 700px" />
      {tile.name && <strong>{tile.name}</strong>}
      <span className="parts">
        {tile.parts.map((x, i) => <span key={i}><i className="swatch" style={{ background: ZONE_INFO[x.zone].color }} />{x.name}{x.where && `, ${x.where}`}</span>)}
        {!tile.project && 'Pas encore modifiée'}
      </span>
    </>
  )
  return tile.href ? <a href={tile.href} draggable={false}>{inside}</a> : <div>{inside}</div>
}
