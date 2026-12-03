/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Base relative : fonctionne sur https://UTILISATEUR.github.io/cripon-edt/ comme
// sur n'importe quel sous-chemin (navigation par hash, aucun chemin profond).
export default defineConfig({
  base: './',
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 2500 },
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/solver/**/*.test.ts', 'tests/private/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60000,
  },
});
