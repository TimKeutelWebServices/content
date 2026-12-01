import { describe, expect, it } from 'vitest'
import { isDDL, numberPlaceholders, sqliteNullOrdering } from '../../src/runtime/internal/connectors/postgresql-sql'

describe('numberPlaceholders', () => {
  it('numbers placeholders outside literals', () => {
    expect(numberPlaceholders('SELECT * FROM t WHERE a = ? AND b = ?'))
      .toBe('SELECT * FROM t WHERE a = $1 AND b = $2')
  })

  it('leaves question marks inside string literals alone', () => {
    // The dump writes values inline — a WhatsApp link was the first casualty.
    const sql = `INSERT INTO t VALUES ('https://api.whatsapp.com/send?phone=1&text=Hallo?', 'Wann?')`
    expect(numberPlaceholders(sql)).toBe(sql)
  })

  it('handles escaped quotes and quoted identifiers', () => {
    expect(numberPlaceholders(`SELECT "a?b" FROM t WHERE x = 'it''s ?' AND y = ?`))
      .toBe(`SELECT "a?b" FROM t WHERE x = 'it''s ?' AND y = $1`)
  })
})

describe('sqliteNullOrdering', () => {
  it('spells out SQLite NULL ordering', () => {
    expect(sqliteNullOrdering('SELECT * FROM _content_r ORDER BY "highlight" DESC, "title" ASC LIMIT 1'))
      .toBe('SELECT * FROM _content_r ORDER BY "highlight" DESC NULLS LAST, "title" ASC NULLS FIRST LIMIT 1')
  })

  it('does not touch queries without ORDER BY or with explicit NULLS', () => {
    expect(sqliteNullOrdering('SELECT * FROM t')).toBe('SELECT * FROM t')
    expect(sqliteNullOrdering('SELECT * FROM t ORDER BY "a" ASC NULLS LAST')).toBe('SELECT * FROM t ORDER BY "a" ASC NULLS LAST')
  })
})

describe('isDDL', () => {
  it('detects schema statements', () => {
    expect(isDDL('CREATE TABLE IF NOT EXISTS _content_info (id TEXT)')).toBe(true)
    expect(isDDL('  drop table x')).toBe(true)
    expect(isDDL('INSERT INTO t VALUES (1)')).toBe(false)
  })
})
