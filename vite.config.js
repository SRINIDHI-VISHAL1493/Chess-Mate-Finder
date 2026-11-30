import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  base: '/Chess-Mate-Finder/',
  test: {
    environment: 'node',
    include: ['src/**/*.test.js'],
    globals: false,
  },
})
