import { describe, expect, it } from 'vitest'
import { isDerivedList, isKeyOf, pageCacheKey, sitemapPaths } from '../../src/runtime/internal/live-cache'

describe('live page cache', () => {
  it('reads the page paths out of a sitemap', () => {
    const xml = `<urlset>
      <url><loc>https://example.com</loc></url>
      <url><loc>https://example.com/blogs/a</loc><image:image><image:loc>https://media.example.com/x.jpg</image:loc></image:image></url>
      <url><loc>https://example.com/blogs/a</loc></url>
      <url><loc>https://example.com/feed.xml</loc></url>
    </urlset>`
    expect(sitemapPaths(xml)).toEqual(['/', '/blogs/a'])
    expect(sitemapPaths('')).toEqual([])
  })

  it('tells a listed page from a deleted one, and from the same page with a query', () => {
    const listed = new Set(['/', '/portfolios/portr%C3%A4t'].map(pageCacheKey))
    const key = (path: string) => `nitro:routes:_:${pageCacheKey(path)}.json`
    expect(pageCacheKey('/')).toMatch(/^index\./)
    expect(isKeyOf(key('/'), listed)).toBe(true)
    expect(isKeyOf(key('/portfolios/portr%C3%A4t'), listed)).toBe(true)
    expect(isKeyOf(`nitro:routes:_:${pageCacheKey('/')}:host.abc.json`, listed)).toBe(true)
    expect(isKeyOf(key('/portfolios/portr%C3%A4t-alt'), listed)).toBe(false)
    expect(isKeyOf(key('/?video=x'), listed)).toBe(false)
  })

  it('drops derived lists, keeps pages and images', () => {
    const entry = (type: string) => ({ value: { headers: { 'content-type': type } } })
    expect(isDerivedList(entry('text/xml; charset=UTF-8'))).toBe(true)
    expect(isDerivedList(entry('application/json'))).toBe(true)
    expect(isDerivedList(entry('text/plain; charset=utf-8'))).toBe(true)
    expect(isDerivedList(entry('text/html;charset=utf-8'))).toBe(false)
    expect(isDerivedList(entry('application/rss+xml'))).toBe(true)
    expect(isDerivedList(entry('image/svg+xml'))).toBe(false)
    expect(isDerivedList({})).toBe(false)
  })
})
