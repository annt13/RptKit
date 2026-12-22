import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import css from './index.css?inline'
import { App } from '@/components/App'
import { start } from '@/core'

// The CSS rides inside the script: Orca loads the editor from this one file.
const style = document.createElement('style')
style.textContent = css
document.head.append(style)

const host = document.createElement('div')
document.body.append(host)
// Draw the layout before opening, so the page knows how wide the design surface is.
flushSync(() => createRoot(host).render(<App />))
await start()
