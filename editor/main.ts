// Orca wraps a .ts entry in its editor page; the interface itself is the bundle built from ../ui
// (React + shadcn/ui), imported by a relative path because Orca loads plugins without a bundler.
import '../dist/main.js'
