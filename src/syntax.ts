import { createRequire } from 'node:module'
import { extname } from 'node:path'
import type { Language, Node } from 'web-tree-sitter'

const require = createRequire(import.meta.url)
export const grammars: Readonly<Record<string, string>> = Object.freeze({
  '.ts': 'typescript', '.tsx': 'tsx', '.js': 'javascript', '.jsx': 'javascript', '.mjs': 'javascript',
  '.py': 'python', '.java': 'java', '.c': 'c', '.h': 'c', '.cpp': 'cpp', '.cc': 'cpp', '.hpp': 'cpp',
  '.rs': 'rust', '.go': 'go', '.html': 'html', '.css': 'css'
})
const cache = new Map<string, Promise<Language>>()
let initialized: Promise<void> | undefined
const declarations = new Set(['class_declaration', 'class_definition', 'function_declaration', 'function_definition',
  'function_item', 'method_definition', 'method_declaration', 'interface_declaration', 'type_alias_declaration',
  'struct_item', 'enum_item', 'struct_specifier', 'enum_specifier', 'record_declaration', 'type_spec'])
const importTypes = new Set(['import_statement', 'export_statement', 'import_from_statement', 'import_declaration',
  'preproc_include', 'use_declaration', 'mod_item', 'import_spec'])
const callTypes = new Set(['call_expression', 'call', 'method_invocation'])
const identifier = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/

export async function parseMetadata(path: string, text: string) {
  if (extname(path).toLowerCase() === '.sql') return (await import('./sql-syntax.js')).parseSqlMetadata(text)
  const symbols: { name: string; line: number }[] = []
  const imports = new Set<string>()
  const calls = new Set<string>()
  const grammar = grammars[extname(path).toLowerCase()]
  if (!grammar) return { symbols, imports: [], calls: [] }
  const { Language, Parser } = await import('web-tree-sitter')
  await (initialized ??= Parser.init())
  let language = cache.get(grammar)
  if (!language) {
    language = Language.load(require.resolve(`tree-sitter-wasms/out/tree-sitter-${grammar}.wasm`))
    cache.set(grammar, language)
  }
  const parser = new Parser()
  try {
    parser.setLanguage(await language)
    const tree = parser.parse(text)
    if (!tree) return { symbols, imports: [], calls: [] }
    try {
      const cursor = tree.walk()
      let visited = 0
      let more = true
      try {
        while (more && visited++ < 10000) {
          const node = cursor.currentNode
          if (declarations.has(node.type) && symbols.length < 24) {
            let name = node.childForFieldName('name') ?? node.childForFieldName('declarator')
            for (let depth = 0; name && depth < 8 && !identifier.test(name.text); depth++) {
              name = name.childForFieldName('declarator') ?? name.childForFieldName('name')
            }
            if (name && identifier.test(name.text)) symbols.push({ name: name.text, line: name.startPosition.row + 1 })
          }
          if (importTypes.has(node.type) && imports.size < 12) addImport(node, imports)
          if (callTypes.has(node.type) && calls.size < 24) {
            const name = node.childForFieldName('function') ?? node.childForFieldName('name')
            if (name && identifier.test(name.text)) calls.add(name.text)
          }
          if (cursor.gotoFirstChild()) continue
          while (!(more = cursor.gotoNextSibling()) && cursor.gotoParent()) { /* ascend to next sibling */ }
        }
      } finally { cursor.delete() }
    } finally { tree.delete() }
  } finally { parser.delete() }
  return { symbols, imports: [...imports], calls: [...calls] }
}

function addImport(node: Node, imports: Set<string>) {
  const source = node.childForFieldName('source') ?? node.childForFieldName('path')
  const quoted = source && /^["']([0-9A-Za-z_./-]{1,180})["']$/.exec(source.text)
  if (quoted) { imports.add(quoted[1]); return }
  const snippet = node.text.slice(0, 230)
  const python = /^(?:from|import)\s+([a-zA-Z_.][a-zA-Z0-9_.]{0,160})(?=\s|,|$)/.exec(snippet)
  if (python && (node.type === 'import_from_statement' || !snippet.endsWith(';'))) imports.add(python[1])
  const rust = /^mod\s+([A-Za-z_]\w{0,63});$/.exec(snippet)
  if (rust) imports.add('./' + rust[1] + '.rs')
}
