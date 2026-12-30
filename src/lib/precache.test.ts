import { describe, it, expect } from 'vitest'
import { dedupePrecacheUrls, isFromThisDeploy, precacheVersion, toPrecachePaths } from './precache'

// The install used `cache.addAll()`, which rejects with InvalidStateError on a
// repeated URL, and the injected manifest can repeat one: vite-plugin-pwa adds
// the web app manifest's icons to the precache list, so an icon that also
// matches `globPatterns` is listed once from each source. Adding `svg` to those patterns (F72) put three
// icons in twice — and the service worker then failed to INSTALL, so no page
// was controlled, the offline shell stopped existing, and all seven hardening
// legs went red at once. That is a wildly disproportionate consequence for a
// repeated string, which is why it is handled here rather than avoided upstream.
describe('dedupePrecacheUrls', () => {
  it('collapses a URL listed by both globPatterns and the manifest icons', () => {
    expect(dedupePrecacheUrls([
      { url: 'index.html', revision: 'a' },
      { url: 'favicon.svg', revision: 'b' },
      { url: 'icon-192.png', revision: 'c' },
      { url: 'favicon.svg', revision: 'b' },
      { url: 'icon-192.png', revision: 'c' },
    ])).toEqual(['index.html', 'favicon.svg', 'icon-192.png'])
  })

  it('keeps first-seen order, so the shell is still cached first', () => {
    expect(dedupePrecacheUrls([
      { url: 'index.html' }, { url: 'a.js' }, { url: 'index.html' }, { url: 'b.js' },
    ])).toEqual(['index.html', 'a.js', 'b.js'])
  })

  it('collapses entries that differ only by revision', () => {
    // Same URL, two revisions: still one request.
    expect(dedupePrecacheUrls([
      { url: 'favicon.svg', revision: 'one' },
      { url: 'favicon.svg', revision: 'two' },
    ])).toEqual(['favicon.svg'])
  })

  it('leaves a list with no duplicates untouched', () => {
    const urls = [{ url: 'index.html' }, { url: 'assets/a.js' }, { url: 'assets/b.css' }]
    expect(dedupePrecacheUrls(urls)).toEqual(['index.html', 'assets/a.js', 'assets/b.css'])
  })

  it('handles an empty manifest', () => {
    expect(dedupePrecacheUrls([])).toEqual([])
  })
})

describe('toPrecachePaths', () => {
  it('roots a relative entry so it matches a request pathname', () => {
    expect(toPrecachePaths(['index.html', 'assets/a.js'])).toEqual(['/index.html', '/assets/a.js'])
  })

  it('leaves an already-rooted entry alone', () => {
    expect(toPrecachePaths(['/index.html'])).toEqual(['/index.html'])
  })

  it('reduces an absolute URL to its pathname', () => {
    expect(toPrecachePaths(['https://example.com/assets/a.js'])).toEqual(['/assets/a.js'])
  })

  it('keeps the three forms distinguishable from one another', () => {
    expect(toPrecachePaths(['a.js', '/a.js', 'https://example.com/a.js']))
      .toEqual(['/a.js', '/a.js', '/a.js'])
  })
})

describe('precacheVersion', () => {
  const deploy = [
    { url: 'index.html', revision: 'r1' },
    { url: 'assets/index-AAAA.js', revision: null },
    { url: 'assets/Settings-BBBB.js', revision: null },
  ]

  it('is stable for the same list', () => {
    expect(precacheVersion(deploy)).toBe(precacheVersion(deploy.map(e => ({ ...e }))))
  })

  it('changes when a hashed asset is renamed', () => {
    const next = deploy.map(e => e.url === 'assets/Settings-BBBB.js' ? { ...e, url: 'assets/Settings-CCCC.js' } : e)
    expect(precacheVersion(next)).not.toBe(precacheVersion(deploy))
  })

  it('changes when only an unhashed file\'s revision does', () => {
    // index.html keeps its URL across deploys; its revision is the only signal.
    const next = deploy.map(e => e.url === 'index.html' ? { ...e, revision: 'r2' } : e)
    expect(precacheVersion(next)).not.toBe(precacheVersion(deploy))
  })

  it('ignores the order the build listed files in', () => {
    expect(precacheVersion([...deploy].reverse())).toBe(precacheVersion(deploy))
  })

  it('is usable as part of a cache name', () => {
    expect(precacheVersion(deploy)).toMatch(/^[0-9a-z]+$/)
    expect(precacheVersion([])).toMatch(/^[0-9a-z]+$/)
  })
})

// Cloudflare's servers do not all switch to a deploy at the same moment. One that
// has not answers with the previous deploy, always with status 200: its home page
// for a script it has never heard of, and its home page for the home page.
describe('isFromThisDeploy', () => {
  const paths = ['/index.html', '/assets/index-NEW1.js', '/assets/index-SAME.css', '/assets/Work_out-N-2.js']
  const shell = (script: string) => `<!doctype html>
    <link rel="icon" href="/favicon.svg" />
    <script type="module" crossorigin src="/assets/${script}"></script>
    <link rel="stylesheet" crossorigin href="/assets/index-SAME.css">`
  const page = (body: string) => new Response(body, { headers: { 'content-type': 'text/html; charset=utf-8' } })
  const file = (type: string) => new Response('contents', { headers: { 'content-type': type } })

  it.each([
    ['/assets/Work_out-N-2.js', 'application/javascript'],
    ['/assets/index-SAME.css', 'text/css; charset=utf-8'],
    ['/assets/sqlite3-NEW1.wasm', 'application/wasm'],
    ['/favicon.svg', 'image/svg+xml'],
    ['/manifest.webmanifest', 'application/manifest+json'],
  ])('takes %s as %s, and not as a home page', async (path, type) => {
    expect(await isFromThisDeploy(path, file(type), paths)).toBe(true)
    expect(await isFromThisDeploy(path, page(shell('index-OLD1.js')), paths)).toBe(false)
    // Whichever deploy the home page is from, it is not this file.
    expect(await isFromThisDeploy(path, page(shell('index-NEW1.js')), paths)).toBe(false)
  })

  it('takes a file sent without a type', async () => {
    expect(await isFromThisDeploy('/assets/index-NEW1.js', new Response(new Uint8Array(1)), paths)).toBe(true)
  })

  it('takes the home page that loads this deploy, and leaves it readable for the cache', async () => {
    const response = page(shell('index-NEW1.js'))
    expect(await isFromThisDeploy('/index.html', response, paths)).toBe(true)
    expect(await response.text()).toContain('index-NEW1.js')
  })

  it('refuses the home page of the previous deploy, although some of its assets are still in this one', async () => {
    expect(await isFromThisDeploy('/index.html', page(shell('index-OLD1.js')), paths)).toBe(false)
  })

  it('refuses a page that loads nothing, such as a notice sent with status 200', async () => {
    expect(await isFromThisDeploy('/index.html', page('<h1>Down for maintenance</h1>'), paths)).toBe(false)
  })
})
