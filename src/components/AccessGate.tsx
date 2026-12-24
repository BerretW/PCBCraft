import React, { useEffect, useState } from 'react';
import { acceptEditLink, getCurrentUser, getSetupStatus, type AuthUser } from '../services/backend';
import { SetupWizard } from './SetupWizard';
import { AuthDialog } from './AuthDialog';
import { SharedProjectViewer } from './SharedProjectViewer';

export function AccessGate({ children }: { children: (user: AuthUser) => React.ReactNode }) {
  const [shareRoute, setShareRoute] = useState(() => /^\/share\/(view|edit)\/([\w-]{43})\/?$/.exec(window.location.pathname));
  const [user, setUser] = useState<AuthUser | null>(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const [codeRequired, setCodeRequired] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const publicView = shareRoute?.[1] === 'view';

  const completeLogin = async (authenticated: AuthUser) => {
    try {
      if (shareRoute?.[1] === 'edit') {
        await acceptEditLink(shareRoute[2]);
        window.history.replaceState(null, '', '/');
        setShareRoute(null);
      }
      setError('');
      setUser(authenticated);
      setSetupRequired(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Sdílený projekt nelze otevřít.');
    }
  };

  useEffect(() => {
    if (publicView) return;
    let active = true;
    void Promise.all([getSetupStatus(), getCurrentUser()]).then(async ([status, currentUser]) => {
      if (!active) return;
      setSetupRequired(status.setupRequired);
      setCodeRequired(status.codeRequired);
      if (!status.setupRequired && currentUser) await completeLogin(currentUser);
      if (active) setReady(true);
    }).catch((reason) => {
      if (!active) return;
      setError(reason instanceof Error ? reason.message : 'Server není dostupný.');
      setReady(true);
    });
    const endSession = () => {
      setUser(null);
      setError('');
    };
    window.addEventListener('pcbcraft-session-ended', endSession);
    return () => {
      active = false;
      window.removeEventListener('pcbcraft-session-ended', endSession);
    };
  }, [publicView]);

  if (publicView && shareRoute) return <SharedProjectViewer token={shareRoute[2]} />;
  if (error) {
    return (
      <main className="flex h-screen items-center justify-center bg-[#181B20] p-6 text-white">
        <div role="alert" className="max-w-md space-y-4">
          <p>{error}</p>
          <button onClick={() => window.location.reload()} className="rounded bg-[#2E7DDF] px-4 py-2">Zkusit znovu</button>
          <a href="/" className="ml-4 underline">Úvodní stránka</a>
        </div>
      </main>
    );
  }
  if (!ready) return <main className="grid h-screen place-items-center bg-[#181B20] text-white">Načítám přihlášení…</main>;
  if (setupRequired) return <SetupWizard codeRequired={codeRequired} onAuthenticated={completeLogin} />;
  if (user) return <>{children(user)}</>;
  return (
    <main className="h-screen bg-[#181B20]">
      <AuthDialog open onAuthenticated={completeLogin} />
    </main>
  );
}
