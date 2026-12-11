import './index.css';
// Bundled by Vite into the SPA's own CSS — the standalone server must serve
// every asset itself (no CDN).
import '@xterm/xterm/css/xterm.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { isBrowserRuntime } from './runtime';

async function main() {
  const hermesMode =
    window.location.pathname === '/hermes' || window.location.pathname === '/hermes/';
  if (hermesMode) {
    const { default: HermesApp } = await import('./hermes/HermesApp.js');
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <HermesApp />
      </StrictMode>,
    );
    return;
  }

  // browserMock is for Vite dev mode only (UI prototyping without a server).
  // In standalone server mode, assets are loaded server-side and sent over WebSocket.
  if (isBrowserRuntime && import.meta.env.DEV) {
    const { initBrowserMock } = await import('./browserMock.js');
    await initBrowserMock();
  }
  const { default: App } = await import('./App.js');
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

main().catch(console.error);
