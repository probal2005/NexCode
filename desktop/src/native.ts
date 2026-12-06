import { Channel, invoke } from '@tauri-apps/api/core'
import type { BridgeMessage, BridgeTransport, Opened } from './protocol.ts'

export const nativeTransport: BridgeTransport = {
  async open(reconnect, deliver) {
    const events = new Channel<BridgeMessage>()
    events.onmessage = deliver
    return invoke<Opened | null>(reconnect ? 'reconnect_workspace' : 'open_workspace', { events })
  },
  send: (generation, id, method, params) => invoke('send_request', { generation, id, method, params })
}
