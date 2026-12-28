/**
 * Le logo : un A en pignon, pierres à gauche (la maison aujourd'hui), enduit à droite (le projet), et le fil à plomb entre les deux.
 * Mêmes tracés que assets/logo.svg, sur une grille de 64. Les couleurs suivent le fond : voir « .nuit » dans styles.css.
 */
const STONES = [
  // De bas en haut
  'M6.67 50.71Q7.46 49.2 9.15 49.32L20.24 50.08Q21.94 50.2 21.15 51.71L17.62 58.49Q16.84 60 15.14 60L3.54 60Q1.84 60 2.62 58.49z',
  'M13.43 37.71Q14.22 36.2 15.9 35.95L28.77 34.08Q30.45 33.83 29.66 35.34L23.97 46.29Q23.18 47.8 21.49 47.68L10.4 46.92Q8.7 46.8 9.49 45.29z',
  'M21.23 22.71Q22.02 21.2 23.69 21.52L28.83 22.48Q30.5 22.8 30.5 24.5L30.5 29.73Q30.5 31.43 28.82 31.69L17.14 33.54Q15.46 33.8 16.25 32.29z',
  'M30.27 5.33Q30.5 4.88 30.5 5.38L30.5 18.7Q30.5 20.4 28.84 20.03L24.92 19.17Q23.26 18.8 24.05 17.29z',
]
const WALL = 'M33.5 4.88L33.5 33.73L47.16 60L62.16 60z'
const BOB = 'M30 43.5h4v3L36.9 48.3v4.2L32 61l-4.9-8.5v-4.2L30 46.5z'

/** `built` : part des pierres déjà posées, de 0 à 1. Sert de jauge pendant un travail. */
export function Mark({ built = 1, className = 'mark' }: { built?: number; className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      {STONES.map((d, i) => <path key={d} className={built * STONES.length > i ? 'stone' : 'stone to-come'} d={d} />)}
      <path className="wall" d={WALL} />
      <path className="thread" d="M31.1 4.9h1.8v29.4h-1.8z" />
      <g className="hanging"><path className="thread" d="M31.1 33.7h1.8V44h-1.8z" /><path className="thread" d={BOB} /></g>
    </svg>
  )
}

export const Logo = () => <><Mark />Aplomb</>

/** Le plomb seul, au bout d'un fil de 3 px. */
export const PLUMB = <><path className="thread" d="M31.25 33.5h1.5V44h-1.5z" /><path className="thread" d={BOB} /></>
