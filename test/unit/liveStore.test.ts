import { describe, expect, it } from 'vitest'
import { assertEnv, assertPath } from '../../src/runtime/internal/live-store'

describe('live store guards', () => {
  it('accepts plain environment names only (they become schema names)', () => {
    expect(assertEnv('preview')).toBe('preview')
    expect(assertEnv('prod_2')).toBe('prod_2')
    for (const bad of ['Prod', 'pre-view', 'x; DROP SCHEMA prod', '', '1prod', 'public.prod']) {
      expect(() => assertEnv(bad)).toThrow()
    }
  })

  it('keeps paths inside the content directory', () => {
    expect(assertPath('carloskremm/blogs/a.md')).toBe('carloskremm/blogs/a.md')
    expect(assertPath('/carloskremm/site.yml')).toBe('carloskremm/site.yml')
    for (const bad of ['../etc/passwd', 'a/../../b', 'a//b', '', 'a/\0b']) {
      expect(() => assertPath(bad)).toThrow()
    }
  })
})
