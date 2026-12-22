import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { fileURLToPath } from 'node:url'

// Orca loads plugins without a bundler, so everything (React, Radix, CSS) goes into one ES module
// inside the plugin folder. node_modules stays here: Orca counts every file of the plugin folder.
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  build: {
    outDir: '../plugin/dist',
    emptyOutDir: true,
    target: 'es2022',
    cssCodeSplit: false,
    modulePreload: false,
    sourcemap: false,
    rollupOptions: {
      input: 'src/main.tsx',
      output: { format: 'es', entryFileNames: 'main.js', codeSplitting: false }
    }
  }
})
