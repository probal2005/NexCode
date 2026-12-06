import { Fault, fields, string } from './core.js'

const kinds = ['mcp', 'tool', 'analyzer', 'provider', 'template', 'ide'] as const
const permissions = ['workspace.read', 'workspace.write', 'process.execute', 'network', 'credentials'] as const
type Permission = typeof permissions[number]

function identifier(value: unknown) {
  const result = string(value, 64)
  if (!/^[a-z][a-z0-9-]*$/.test(result)) throw new Fault('INPUT', 'Invalid extension identifier')
  return result
}

function array(value: unknown, limit: number): unknown[] {
  if (!Array.isArray(value) || value.length > limit) throw new Fault('INPUT', 'Invalid extension manifest collection')
  return value
}

export function inspectExtension(value: unknown) {
  const { version, id, kind, tools } = fields(value, ['version', 'id', 'kind', 'tools'])
  if (version !== 1 || typeof kind !== 'string' || !kinds.some(candidate => candidate === kind)) {
    throw new Fault('INPUT', 'Unsupported extension manifest version or kind')
  }
  const seen = new Set<string>()
  const declarations = array(tools, 24).map(tool => {
    const { name, requires, parameters } = fields(tool, ['name', 'requires', 'parameters'])
    const toolName = identifier(name)
    if (seen.has(toolName)) throw new Fault('INPUT', 'Duplicate extension tool')
    seen.add(toolName)
    const capabilities = array(requires, permissions.length).map(capability => {
      if (typeof capability !== 'string' || !permissions.some(entry => entry === capability)) {
        throw new Fault('INPUT', 'Unknown extension capability')
      }
      return capability as Permission
    })
    if (new Set(capabilities).size !== capabilities.length) throw new Fault('INPUT', 'Duplicate extension capability')
    const schema = fields(parameters, ['type', 'properties', 'required'])
    if (schema.type !== 'object' || !schema.properties || typeof schema.properties !== 'object' || Array.isArray(schema.properties)) {
      throw new Fault('INPUT', 'Extension parameters must describe an object')
    }
    const entries = Object.entries(schema.properties)
    if (entries.length > 16) throw new Fault('LIMIT', 'Too many extension parameters')
    const properties = Object.fromEntries(entries.map(([key, item]) => {
      const { type } = fields(item, ['type'])
      if (type !== 'string' && type !== 'integer' && type !== 'boolean') throw new Fault('INPUT', 'Unsupported extension parameter type')
      return [identifier(key), { type }]
    }))
    const required = array(schema.required, 16).map(identifier)
    if (required.some(key => !Object.hasOwn(properties, key)) || new Set(required).size !== required.length) {
      throw new Fault('INPUT', 'Invalid required extension parameter')
    }
    return { name: toolName, requires: capabilities, parameters: { type: 'object', properties, required } }
  })
  return { version, id: identifier(id), kind, tools: declarations, status: 'inspection-only', grants: [] }
}
