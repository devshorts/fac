import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { App } from './app.js';
import { createDashboardClient } from './dashboard-client.js';
import { applyPalette } from './palette-style.js';
import './styles.css';

const root = document.getElementById('root');
if (root === null) {
  throw new Error('index.html has no #root');
}

applyPalette(document.documentElement);

createRoot(root).render(
  <StrictMode>
    <App
      client={createDashboardClient(window.location.origin)}
      openEvents={url => new EventSource(url)}
      clock={() => new Date()}
    />
  </StrictMode>
);
