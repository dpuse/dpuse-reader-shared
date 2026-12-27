// ── External Dependencies & Registrations
import { defineConfig } from 'vite';
import dts from 'vite-plugin-dts';
import Sonda from 'sonda/vite';
import { fileURLToPath, URL } from 'node:url';

// ── DPUse Framework
import { recordShippedPackages } from '@dpuse/dpuse-development/vite';

// ── Data
import config from './config.json' with { type: 'json' };

// ── Vite Configuration ───────────────────────────────────────────────────────────────────────────────────────────────

const RUST_ENTRY_PATH = fileURLToPath(new URL('src/rust.ts', import.meta.url));

const viteConfig = defineConfig({
    build: {
        // Two entries. The first is the module loaded at run time, and the only file at the top of 'dist', which is
        // what is uploaded. The second is the wrapper the Rust parser tools install from npm and bundle.
        lib: {
            entry: { [config.id]: fileURLToPath(new URL('src/index.ts', import.meta.url)), 'rust/index': RUST_ENTRY_PATH },
            fileName: (format, entryName) => `${entryName}.${format}.js`,
            formats: ['es']
        },
        rolldownOptions: {
            // The wrapper leaves 'dpuse-shared' for the tool that bundles it, so the tool holds one copy. The module
            // loaded at run time has no bundler after it, so it carries what it uses.
            external: (id, importer) => id.startsWith('https://engine-eu.dpuse.app/') || (id === '@dpuse/dpuse-shared' && importer === RUST_ENTRY_PATH),
            plugins: [Sonda({ filename: 'index', format: 'json', brotli: false, gzip: true, open: false, outputDir: './bundle-analysis-reports/sonda' })]
        },
        sourcemap: 'hidden',
        target: 'es2025'
    },
    // Tests and config files sit in the tsconfig so they get type-checked, but their declarations must not reach the
    // published package. 'entryRoot' keeps the types under 'dist/types/src', where package.json points.
    // 'recordShippedPackages' writes the record of what the build ships, which 'npm run document' lists licences from.
    plugins: [dts({ entryRoot: '.', exclude: ['tests/**', '*.config.*'], outDirs: 'dist/types' }), recordShippedPackages()],
    resolve: {
        alias: {
            '~': fileURLToPath(new URL('./', import.meta.url)),
            '@': fileURLToPath(new URL('src', import.meta.url))
        }
    }
});

export default viteConfig;
