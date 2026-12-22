import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import ErrorBoundary from './components/ErrorBoundary';
import './index.css';

// iOS Safari n'applique :active (retour tactile) que si un écouteur touch existe sur le document.
document.addEventListener('touchstart', () => undefined, { passive: true });

// Si une mise à jour a remplacé un morceau JS encore référencé par un ancien onglet/cache, on recharge une seule fois.
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  try {
    const key = 'teleboutik:preload-retried';
    if (sessionStorage.getItem(key) === '1') return;
    sessionStorage.setItem(key, '1');
  } catch { /* ignore */ }
  window.location.reload();
});

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary scope="root">
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
