import { createRoot } from 'react-dom/client'
import { App } from './App.tsx'
import { nativeTransport } from './native.ts'
import './styles.css'

createRoot(document.getElementById('root')!).render(<App transport={nativeTransport} />)
