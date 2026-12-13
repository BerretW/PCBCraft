import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { AccessGate } from './components/AccessGate.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <AccessGate>
      {(user) => <App initialUser={user} />}
    </AccessGate>
  </ErrorBoundary>
);
