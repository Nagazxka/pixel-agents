import '../index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import HermesApp from './HermesApp.js';
import { HubRoomLayout } from './HubProductRail.js';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HubRoomLayout>
      <HermesApp feedEndpoint="./feed" />
    </HubRoomLayout>
  </StrictMode>,
);
