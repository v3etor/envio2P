import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';
import vercel from '@astrojs/netlify';

export default defineConfig({
  output: 'server',
  adapter: netlify(),

  integrations: [react()],

  vite: {
    plugins: [tailwindcss()]
  }
});