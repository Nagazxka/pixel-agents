import '../index.css';

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import HermesApp from './HermesApp.js';
import { HubProductRail } from './HubProductRail.js';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <HermesApp feedEndpoint="./feed" headerLink={<HubProductRail />} />
  </StrictMode>,
);