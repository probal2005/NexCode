import { execFileSync } from 'node:child_process'
import { closeSync, constants, fstatSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'

function signPermit() {
  const [input, key, destination, ...extra] = process.argv.slice(2)
  if (!input || !key || !destination || extra.length) {
    throw new Error('Usage: node scripts/sign-permit.mjs PAYLOAD.json ISSUER.pem PERMIT.json')
  }
  const fd = openSync(input, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  let payload
  try {
    const file = fstatSync(fd)
    if (!file.isFile() || file.size > 8192 || (file.mode & 0o022)) {
      throw new Error('Use protected qualification metadata of at most 8192 bytes')
    }
    payload = readFileSync(fd, 'utf8')
  } finally { closeSync(fd) }
  const record = JSON.parse(payload)
  const now = Date.now()
  if (!record || record.version !== 1 || !['groq', 'cloudflare'].includes(record.provider) ||
      !['workspace', 'synthetic'].includes(record.scope) || record.hardFree !== true ||
      record.privacyApproved !== true || !/^[a-f0-9]{64}$/.test(record.credentialSha256 ?? '') ||
      typeof record.evidence !== 'string' || !record.evidence.trim() || record.evidence.length > 200 ||
      !Number.isSafeInteger(record.expires) || record.expires <= now || record.expires > now + 7 * 86400000 ||
      Buffer.byteLength(payload) > 8192 || !isAbsolute(record.workspace) || realpathSync(record.workspace) !== record.workspace) {
    throw new Error('Review the account, workspace, scope, evidence, digest, and expiry before signing')
  }
  const resolvedKey = realpathSync(key)
  const targetDir = realpathSync(dirname(resolve(destination)))
  for (const path of [realpathSync(input), resolvedKey, targetDir]) {
    const inside = relative(record.workspace, path)
    if (!inside || (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('../'))) {
      throw new Error('Keep permit metadata and the issuer key outside the selected workspace')
    }
  }
  const keyFd = openSync(resolvedKey, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const info = fstatSync(keyFd)
    if (!info.isFile() || (info.mode & 0o077) || info.uid !== process.getuid?.()) {
      throw new Error('Issuer key must be a private, user-owned file')
    }
    const temp = mkdtempSync(join(tmpdir(), 'nexcode-permit-'))
    try {
      const snapshot = join(temp, 'payload')
      writeFileSync(snapshot, payload, { mode: 0o600, flag: 'wx' })
      // Inherit the terminal for OpenSSL's private-key passphrase prompt.
      const signature = execFileSync('/usr/bin/openssl', ['pkeyutl', '-sign', '-rawin', '-inkey',
        '/proc/self/fd/3', '-in', snapshot], { stdio: ['inherit', 'pipe', 'inherit', keyFd], maxBuffer: 4096 })
      if (signature.length !== 64) throw new Error('Use an Ed25519 issuer key')
      writeFileSync(join(targetDir, basename(resolve(destination))), JSON.stringify({ payload, signature: signature.toString('base64') }) + '\n',
        { mode: 0o600, flag: 'wx' })
      process.stdout.write('Permit signed offline. Validate it with /check-permit before requesting any probe.\n')
    } finally { rmSync(temp, { recursive: true, force: true }) }
  } finally { closeSync(keyFd) }
}

try { signPermit() }
catch (error) {
  // Do not log JSON parsing snippets, raw file contents, or subprocess diagnostic objects.
  const code = error?.code
  process.stderr.write(code === 'EEXIST' ? 'The output already exists. Select a new permit path.\n' :
    'Permit signing failed. Check the protected files, reviewed payload, and Ed25519 key.\n')
  process.exitCode = 1
}
