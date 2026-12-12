import { defineConfig, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

function stripFileDevRedirect(): Plugin {
  return {
    name: 'strip-file-dev-redirect',
    apply: 'build',
    transformIndexHtml(html) {
      return html.replace(/<script\s+data-dev-redirect>[\s\S]*?<\/script>\s*/i, '');
    },
  };
}

export default defineConfig({
  plugins: [stripFileDevRedirect(), react(), viteSingleFile()],
  base: './',
  worker: {
    format: 'iife',
  },
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
