import {defineConfig} from 'vite';
import react from '@vitejs/plugin-react';
import {dprBridge} from './server/dpr-bridge.mjs';

// Standalone app: deliberately outside the pnpm workspace globs (see README).
// dprBridge: dev-server only, off unless HYPERION_SIDECAR_DIR is set (see README "Ask sidebar").
export default defineConfig({
  plugins: [react(), dprBridge()],
  server: {host: '127.0.0.1', port: 5180, strictPort: true},
  preview: {host: '127.0.0.1', port: 5181, strictPort: true},
});
