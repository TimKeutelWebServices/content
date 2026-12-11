import { describe, expect, it } from 'vitest'
import { isDerivedList, isKeyOf, isPage, pageCacheKey, sitemapPaths } from '../../src/runtime/internal/live-cache'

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

  it('drops derived lists, keeps the data routes a render reads', () => {
    const entry = (type: string) => ({ value: { headers: { 'content-type': type } } })
    const key = (path: string) => `nitro:routes:_:${pageCacheKey(path)}.json`
    expect(isDerivedList(key('/sitemap.xml'), entry('text/xml; charset=UTF-8'))).toBe(true)
    expect(isDerivedList(key('/sitemap.xml'), { value: { headers: { 'Content-Type': 'text/xml' } } })).toBe(true)
    expect(isDerivedList(key('/blogs/feed.xml'), entry('application/rss+xml'))).toBe(true)
    expect(isDerivedList(key('/llms.txt'), entry('text/plain; charset=utf-8'))).toBe(true)
    expect(isDerivedList(key('/__sitemap__/nuxt-content-urls.json'), entry('application/json'))).toBe(true)
    expect(isDerivedList(key('/api/imageSize?src=a'), entry('application/json'))).toBe(false)
    expect(isDerivedList(key('/logo.svg'), entry('image/svg+xml'))).toBe(false)
    expect(isDerivedList(key('/blogs'), entry('text/html;charset=utf-8'))).toBe(false)
    expect(isPage(entry('text/html;charset=utf-8'))).toBe(true)
    expect(isPage(entry('application/json'))).toBe(false)
    expect(isPage({})).toBe(false)
  })
})
