import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EngineClient } from '../src/protocol.ts'
import type { BridgeMessage, BridgeTransport } from '../src/protocol.ts'

test('stream handling discards stale generations, invalid payloads, and duplicate sequences', async () => {
  let deliver: (message: BridgeMessage) => void = () => {}
  const transport: BridgeTransport = {
    async open(_reconnect, receive) { deliver = receive; return { workspace: '/fixture', generation: 5 } },
    async send() {}
  }
  const client = new EngineClient(transport, () => {})
  await client.connect()
  const output: string[] = []
  const plan = client.request('v1.plan', { goal: 'Inspect' }, item => { if (item.data.text) output.push(item.data.text) })
  const event = (generation: number, sequence: number, text: unknown) => deliver({
    kind: 'frame', generation, frame: { jsonrpc: '2.0', method: 'v1.event', params: {
      requestId: plan.id, event: { version: 1, sequence, session: 'fixture', type: 'delta', data: { text } }
    } }
  })
  event(4, 1, 'stale')
  event(5, 1, 'valid')
  event(5, 1, 'duplicated')
  event(5, 2, { malformed: true })
  deliver({ kind: 'frame', generation: 5, frame: { jsonrpc: '2.0', id: plan.id,
    result: { id: 'fixture', goal: 'Inspect', state: 'completed', turns: [] } } })
  assert.equal((await plan.promise).state, 'completed')
  assert.deepEqual(output, ['valid'])
})

test('disconnect rejects pending calls and reconnect uses a new generation; cancel targets the plan ID', async () => {
  let deliver: (message: BridgeMessage) => void = () => {}
  let generation = 0
  const sent: unknown[][] = []
  let disconnected = false
  const client = new EngineClient({
    async open(_reconnect, receive) { deliver = receive; return { generation: ++generation, workspace: '/fixture' } },
    async send(...args) { sent.push(args) }
  }, () => { disconnected = true })
  await client.connect()
  const plan = client.request('v1.plan', { goal: 'Inspect' })
  const cancel = client.request('v1.cancel', { id: plan.id })
  deliver({ kind: 'frame', generation: 1, frame: { jsonrpc: '2.0', id: cancel.id, result: { cancelled: true } } })
  assert.equal((await cancel.promise).cancelled, true)
  assert.deepEqual(sent[1].slice(2), ['v1.cancel', { id: plan.id }])
  deliver({ kind: 'closed', generation: 1 })
  await assert.rejects(plan.promise, /disconnected/i)
  assert.equal(disconnected, true)
  await client.connect(true)
  const inventory = client.request('v1.inventory', {})
  deliver({ kind: 'frame', generation: 2, frame: { jsonrpc: '2.0', id: inventory.id, result: ['README.md'] } })
  assert.deepEqual(await inventory.promise, ['README.md'])
})
