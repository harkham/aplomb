// The drawer of the « Modifier » screen, rendered to HTML without a browser: Vite reads the TSX that Node cannot run.
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, test } from 'node:test'
import { createElement, type FunctionComponent } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { angleOf, type Assembly, type Picture, type Project, type View } from '../shared/types.ts'

const vite = await createServer({ configFile: false, root: path.join(import.meta.dirname, '../web'), logLevel: 'error', appType: 'custom', server: { middlewareMode: true, ws: false, watch: null }, optimizeDeps: { noDiscovery: true } })
after(() => vite.close())
const { Rail } = (await vite.ssrLoadModule('/src/Rail.tsx')) as { Rail: FunctionComponent<Record<string, unknown>> }

const picture = (id: string) => ({ id, name: `${id}.jpg`, file: `${id}.jpg`, thumb: `${id}-mini.webp`, width: 4, height: 3 }) as Picture
const folder = (id: string, name: string, photoIds: string[]) => ({ id, name, photoIds, instructions: '', assemblies: [], retouches: [], layers: [], works: {} }) as unknown as View
const project = {
  id: 'p', name: 'House', photos: ['a1', 'a2', 'b1', 'b2', 'b3'].map(picture), materials: [], renders: [], scenes: [],
  views: [folder('a', 'North side', ['a1', 'a2']), folder('b', 'Barn', ['b1', 'b2', 'b3']), folder('c', 'Empty one', [])],
} as unknown as Project

/** The names of the folders, and the photos shown, in order. */
const drawer = (root: string, more: object) => {
  const html = renderToStaticMarkup(createElement(Rail, { project, here: angleOf(project, root), whole: false, folded: false, flat: false, onFold() {}, onFlat() {}, ...more }))
  const list = (name: string) => html.match(new RegExp(`<ul class="${name}".*?</ul>`))?.[0] ?? ''
  const links = (name: string) => [...list(name).matchAll(/href="#\/p\/rendus\/(\w+)"/g)].map((m) => m[1])
  const here = (name: string) => list(name).match(/href="#\/p\/rendus\/(\w+)" aria-current/)?.[1]
  return { folders: links('rail-folders'), folder: here('rail-folders'), photos: links('rail-photos'), photo: here('rail-photos') }
}

test('with folders, every folder is listed, with the photos of the open one only', () => {
  assert.deepEqual(drawer('b2', {}), { folders: ['a1', 'b2'], folder: 'b2', photos: ['b1', 'b2', 'b3'], photo: 'b2' })
})

test('without folders, all the photos follow one another', () => {
  assert.deepEqual(drawer('b2', { flat: true }), { folders: [], folder: undefined, photos: ['a1', 'a2', 'b1', 'b2', 'b3'], photo: 'b2' })
})

test('while whole projects are compared, no folder and no photo is the open one', () => {
  assert.deepEqual(drawer('b2', { whole: true }), { folders: ['a1', 'b1'], folder: undefined, photos: [], photo: undefined })
  assert.equal(drawer('b2', { whole: true, flat: true }).photo, undefined)
})

test('the photos of the open folder can be joined into one view, until there is one', () => {
  const button = (photoIds: string[], more: Partial<View> = {}, props: object = {}) => {
    const p = { ...project, views: [{ ...folder('a', 'Office', photoIds), ...more }] } as Project
    const html = renderToStaticMarkup(createElement(Rail, { project: p, here: angleOf(p, 'a1'), whole: false, folded: false, flat: false, onFold() {}, onFlat() {}, onGather() {}, ...props }))
    return html.match(/class="gather"[^>]*>(.*?)<\/(?:button|a)>/)?.[1].replace(/<[^>]+>/g, ' ').trim()
  }
  assert.equal(button(['a1']), undefined, 'one photo has nothing to join')
  assert.equal(button(['a1', 'a2']), 'Assembler plusieurs photos')
  assert.equal(button(['a1', 'a2'], { inside: true }), 'Voir toute la pièce')
  assert.equal(button(['a1', 'a2'], {}, { flat: true }), undefined, 'without folders, nobody knows which photos go together')
  const assembly = (more: Partial<Assembly>) => ({ inside: true, assemblies: [{ id: 'x', status: 'running', photoIds: ['a1', 'a2'], ...more } as Assembly] })
  assert.match(button(['a1', 'a2'], assembly({}))!, /Toute la pièce +En cours/)
  assert.match(button(['a1', 'a2'], assembly({ status: 'error' }))!, /À relancer/)
  assert.equal(button(['a1', 'a2'], assembly({ status: 'done', picture: picture('b1') })), undefined)
})
