import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/react-start/plugin/vite'
import viteReact, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import tailwindcss from '@tailwindcss/vite'
import { paraglideVitePlugin } from '@inlang/paraglide-js'
import { paraglideOptions } from './paraglide.options'

export default defineConfig({
  resolve: { tsconfigPaths: true },
  // allow the cloudflared quick tunnel host in dev
  server: { allowedHosts: ['.trycloudflare.com', 'tunnel.example.com'] },
  plugins: [
    paraglideVitePlugin({ ...paraglideOptions, strategy: [...paraglideOptions.strategy] }),
    tailwindcss(),
    tanstackStart(),
    viteReact(),
    // React Compiler (auto-memoization)
    babel({ presets: [reactCompilerPreset()] }),
  ],
})
