import React, { useState } from 'react';
import { LockKeyhole, X } from 'lucide-react';
import { version } from '../../package.json';
import { registerWithPassword, setupAdmin, signInWithPassword, type AuthUser } from '../services/backend';

interface AuthDialogProps {
  open: boolean;
  onClose?: () => void;
  onAuthenticated: (user: AuthUser) => void | Promise<void>;
  setupRequired?: boolean;
}

export const AuthDialog: React.FC<AuthDialogProps> = ({ open, onClose, onAuthenticated, setupRequired = false }) => {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (!open) return null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    try {
      const user =
        setupRequired
          ? await setupAdmin({ email, displayName, password })
          : mode === 'register'
          ? await registerWithPassword({ email, displayName, password })
          : await signInWithPassword({ email, password });
      await onAuthenticated(user);
      setPassword('');
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Přihlášení se nezdařilo.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4" role="presentation">
      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="auth-dialog-title"
        className="w-full max-w-md rounded-xl border border-[#343E52] bg-[#1C212A] p-6 shadow-2xl"
      >
        <div className="mb-5 flex items-start justify-between">
          <div>
            <h2 id="auth-dialog-title" className="text-lg font-semibold text-white">
              {setupRequired ? 'Nastavení správce' : mode === 'register' ? 'Vytvořit účet' : 'Přihlášení'}
            </h2>
            <p className="mt-1 text-sm text-[#9AA5B4]">
              {setupRequired
                ? 'První spuštění: vytvořte účet správce. Máte-li už účet, zadejte jeho e-mail a současné heslo.'
                : 'Pro používání aplikace se přihlaste ke svému účtu.'}
            </p>
          </div>
          {onClose && <button type="button" onClick={onClose} aria-label="Zavřít" className="text-[#9AA5B4] hover:text-white">
            <X className="h-5 w-5" />
          </button>}
        </div>
        <form onSubmit={submit} className="space-y-4">
          {(setupRequired || mode === 'register') && (
            <label className="block text-sm text-[#C5CCD6]">
              Jméno
              <input
                autoComplete="name"
                maxLength={120}
                required
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                className="mt-1 w-full rounded border border-[#384152] bg-[#14171D] px-3 py-2 text-white outline-none focus:border-[#2E7DDF]"
              />
            </label>
          )}
          <label className="block text-sm text-[#C5CCD6]">
            E-mail
            <input
              type="email"
              autoComplete="email"
              maxLength={254}
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-1 w-full rounded border border-[#384152] bg-[#14171D] px-3 py-2 text-white outline-none focus:border-[#2E7DDF]"
            />
          </label>
          <label className="block text-sm text-[#C5CCD6]">
            Heslo
            <input
              type="password"
              autoComplete={setupRequired || mode === 'register' ? 'new-password' : 'current-password'}
              minLength={12}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="mt-1 w-full rounded border border-[#384152] bg-[#14171D] px-3 py-2 text-white outline-none focus:border-[#2E7DDF]"
            />
            {mode === 'register' && <span className="mt-1 block text-xs text-[#7F8A9B]">Alespoň 12 znaků.</span>}
          </label>
          {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
          <button
            type="submit"
            disabled={busy}
            className="inline-flex w-full items-center justify-center gap-2 rounded bg-[#2E7DDF] px-4 py-2.5 font-medium text-white hover:bg-[#3A8BEE] disabled:opacity-60"
          >
            <LockKeyhole className="h-4 w-4" />
            {busy ? 'Čekejte…' : setupRequired ? 'Nastavit správce' : mode === 'register' ? 'Vytvořit účet' : 'Přihlásit se'}
          </button>
        </form>
        {!setupRequired && <button
          type="button"
          onClick={() => {
            setMode((current) => (current === 'login' ? 'register' : 'login'));
            setError('');
          }}
          className="mt-4 w-full text-center text-sm text-[#58A6FF] hover:text-white"
        >
          {mode === 'register' ? 'Už účet máte? Přihlaste se' : 'Nemáte účet? Vytvořte si ho'}
        </button>}
        <p className="mt-4 text-center text-xs text-[#9AA5B4]">PCBCraft v{version}</p>
      </section>
    </div>
  );
};
