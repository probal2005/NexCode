import { createRoot } from 'react-dom/client'
import { App } from '../src/App.tsx'
import type { BridgeMessage, BridgeTransport } from '../src/protocol.ts'
import '../src/styles.css'

declare global {
  interface Window {
    fixtureOpen: BridgeTransport['open']
    fixtureSend: BridgeTransport['send']
    fixtureDeliver: (message: BridgeMessage) => void
  }
}

const fixture: BridgeTransport = {
  open: (reconnect, deliver) => {
    window.fixtureDeliver = deliver
    return window.fixtureOpen(reconnect, () => {})
  },
  send: (...args) => window.fixtureSend(...args)
}
createRoot(document.getElementById('root')!).render(<App transport={fixture} />)
