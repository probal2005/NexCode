import { SQLite } from '@codemirror/lang-sql'

const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const definitions = /^(?:TABLE|VIEW|INDEX|TRIGGER)$/
const references = /^(?:FROM|JOIN|UPDATE|INTO|REFERENCES)$/

export function parseSqlMetadata(source: string) {
  const symbols: { name: string; line: number }[] = []
  const calls = new Set<string>()
  const root = SQLite.language.parser.parse(source).topNode
  for (let stmt = root.firstChild, count = 0; stmt && count < 256; stmt = stmt.nextSibling, count++) {
    const cursor = stmt.cursor()
    if (!cursor.firstChild()) continue
    let started = false
    let defining = false
    let expecting: 'definition' | 'reference' | undefined
    let visited = 0
    do {
      if (cursor.name === 'Comment' || cursor.name === 'LineComment' || cursor.name === 'BlockComment') continue
      const raw = source.slice(cursor.from, cursor.to)
      const word = cursor.name === 'Keyword' ? raw.toUpperCase() : ''
      if (!started && word === 'CREATE') { started = true; defining = true; continue }
      started = true
      if (defining && definitions.test(word)) { expecting = 'definition'; defining = false; continue }
      if (references.test(word)) { expecting = 'reference'; continue }
      if (expecting === 'definition' && /^(?:IF|NOT|EXISTS)$/.test(word)) continue
      if (expecting && ['Identifier', 'QuotedIdentifier'].includes(cursor.name)) {
        const name = raw.replace(/^["`\[]|["`\]]$/g, '')
        if (identifier.test(name)) {
          if (expecting === 'definition' && symbols.length < 24) {
            symbols.push({ name, line: source.slice(0, cursor.from).split('\n').length })
          } else if (expecting === 'reference' && calls.size < 24) calls.add(name.toLowerCase())
        }
      }
      expecting = undefined
    } while (++visited < 4096 && cursor.next() && cursor.from < stmt.to)
  }
  return { symbols, imports: [], calls: [...calls] }
}
