// The home page, rendered to HTML without a browser: Vite reads the TSX that Node cannot run.
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, test } from 'node:test'
import { createElement, type FunctionComponent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { ProjectSummary, SideSummary } from '../shared/types.ts'

const vite = await createServer({ configFile: false, root: path.join(import.meta.dirname, '../web'), logLevel: 'error', appType: 'custom', server: { middlewareMode: true, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } })
after(() => vite.close())
const { Projects } = (await vite.ssrLoadModule('/src/Home.tsx')) as { Projects: FunctionComponent<Record<string, unknown>> }

const side = (root: string, changed: boolean): SideSummary => ({
  root, name: `Side ${root}`, thumb: `/t/${root}`, ratio: 4 / 3, today: `/today/${root}?a=1`, project: changed ? `/project/${root}?a=1` : null,
  parts: changed ? [{ zone: 'toit', name: 'Slate' }] : [],
})
const summary = (id: string, sides: SideSummary[], more: Partial<ProjectSummary> = {}): ProjectSummary => ({ id, name: `House ${id}`, touchedAt: 0, photos: sides.length, scenes: 0, news: 0, sides, ...more })
const html = (...projects: ProjectSummary[]) => renderToStaticMarkup(createElement(Projects, { projects, onRemove() {}, start: createElement('form') }))
const links = (page: string) => [...page.matchAll(/href="(#[^"]+)"/g)].map((m) => m[1])

test('the current project shows every side, and each photo opens where it is edited', () => {
  const page = html(summary('p', [side('a', true), side('b', false), side('c', false)], { news: 2 }), summary('q', [side('d', true)]))
  assert.deepEqual(links(page), ['#/p/rendus', '#/p/rendus/a', '#/p/rendus/b', '#/p/rendus/c', '#/q/rendus'])
  assert.match(page, /Slate/)
  assert.equal(page.match(/Pas encore modifiée/g)?.length, 2)
  assert.match(page, /2 nouveaux avis/)
})

test('the thread is there only when there is something to compare', () => {
  assert.match(html(summary('p', [side('a', true)])), /role="slider"/)
  assert.doesNotMatch(html(summary('p', [side('a', false)])), /role="slider"/)
})

test('a project without photos asks for some, and without any project an example shows what the app does', () => {
  assert.deepEqual(new Set(links(html(summary('p', [])))), new Set(['#/p/maison']))
  const page = html()
  assert.match(page, /<form>/)
  assert.equal(page.match(/class="project"/g)?.length, 3)
  assert.deepEqual(links(page), [])
})
