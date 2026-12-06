import { createHash, createPublicKey } from 'node:crypto'
import { openSync, readSync, closeSync, constants, realpathSync, fstatSync } from 'node:fs'
import { relative, isAbsolute } from 'node:path'
import { Fault } from './core.js'
import type { Store } from './store.js'

export function localMetadata(path: string, root: string, limit = 16384) {
  const resolved = realpathSync(path)
  const child = relative(root, resolved)
  if (!child || (!isAbsolute(child) && child !== '..' && !child.startsWith('../'))) {
    throw new Fault('PERMISSION', 'Qualification files must be outside the workspace')
  }
  const fd = openSync(resolved, constants.O_NOFOLLOW | constants.O_RDONLY | constants.O_NONBLOCK)
  try {
    const info = fstatSync(fd)
    if (!info.isFile() || (info.mode & 0o022)) throw new Fault('PERMISSION', 'Use a protected regular metadata file')
    const buffer = Buffer.alloc(limit + 1)
    let size = 0
    while (size < buffer.length) {
      const bytes = readSync(fd, buffer, size, buffer.length - size, null)
      if (!bytes) break
      size += bytes
    }
    if (size === buffer.length) throw new Fault('LIMIT', 'Qualification file exceeds size limit')
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer.subarray(0, size))
  } finally { closeSync(fd) }
}

export function issuerIdentity(material: string) {
  // Require a public-key PEM. createPublicKey also accepts private material.
  if (!/^-----BEGIN PUBLIC KEY-----\r?\n[\s\S]+\r?\n-----END PUBLIC KEY-----\s*$/.test(material)) {
    throw new Fault('QUALIFICATION', 'Supply an Ed25519 public key')
  }
  let key
  try { key = createPublicKey(material) }
  catch { throw new Fault('QUALIFICATION', 'Invalid issuer public key') }
  if (key.asymmetricKeyType !== 'ed25519') throw new Fault('QUALIFICATION', 'An Ed25519 public key is required')
  const id = createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex')
  return { id, pem: key.export({ type: 'spki', format: 'pem' }).toString() }
}

export function enrollIssuer(store: Store, material: string) {
  const { id, pem } = issuerIdentity(material)
  store.trustIssuer(id, pem)
  if (!store.issuer(id)) throw new Fault('QUALIFICATION', 'Issuer revoked in this state database')
  return id
}
