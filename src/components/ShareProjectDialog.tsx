import React, { useState } from 'react';
import { createShareLink, shareProject } from '../services/backend';

export function ShareProjectDialog({ projectId, onClose }: { projectId: string; onClose: () => void }) {
  const [links, setLinks] = useState<{ view?: string; edit?: string }>({});
  const [emails, setEmails] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const generate = async (mode: 'view' | 'edit') => {
    setBusy(true);
    setMessage('');
    try {
      const link = await createShareLink(projectId, mode);
      setLinks((current) => ({ ...current, [mode]: link }));
    } catch (reason) {
      setMessage(reason instanceof Error ? reason.message : 'Odkaz se nepodařilo vytvořit.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] grid place-items-center bg-black/70 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="share-title" className="w-full max-w-xl space-y-5 rounded-xl border border-[#343E52] bg-[#1C212A] p-6 text-white">
        <div className="flex items-center justify-between">
          <h2 id="share-title" className="text-lg font-semibold">Sdílení projektu</h2>
          <button onClick={onClose} aria-label="Zavřít sdílení">Zavřít</button>
        </div>
        {(['view', 'edit'] as const).map((mode) => (
          <div key={mode} className="space-y-2 border-t border-[#343E52] pt-3">
            <h3 className="font-medium">{mode === 'view' ? 'Odkaz k prohlížení' : 'Odkaz k úpravám'}</h3>
            <p className="text-sm text-[#9AA5B4]">
              {mode === 'view'
                ? 'Kdokoli s odkazem může projekt prohlížet bez přihlášení. Nemůže jej měnit.'
                : 'Příjemce se musí přihlásit. Poté získá přístup k úpravám projektu.'}
            </p>
            <button disabled={busy} onClick={() => void generate(mode)} className="rounded bg-[#2E7DDF] px-3 py-2 text-sm disabled:opacity-50">
              {links[mode] ? 'Nahradit odkaz novým' : 'Vytvořit odkaz'}
            </button>
            {links[mode] && <input aria-label={mode === 'view' ? 'Prohlížecí odkaz' : 'Editační odkaz'} readOnly value={links[mode]} onFocus={(event) => event.target.select()} className="w-full rounded border border-[#384152] bg-[#14171D] p-2 text-sm" />}
          </div>
        ))}
        <p className="text-xs text-[#9AA5B4]">Nový odkaz zneplatní předchozí odkaz stejného typu. Již udělená oprávnění účtům zůstávají zachována.</p>
        <form className="space-y-2 border-t border-[#343E52] pt-3" onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setMessage('');
          void shareProject(projectId, emails.split(',').map((email) => email.trim()).filter(Boolean))
            .then(() => setMessage('Přístup byl sdílen s uvedenými účty.'))
            .catch((reason) => setMessage(reason instanceof Error ? reason.message : 'Sdílení se nezdařilo.'))
            .finally(() => setBusy(false));
        }}>
          <label htmlFor="share-emails" className="block text-sm">Přímé pozvání k úpravám (e-maily oddělené čárkou)</label>
          <input id="share-emails" required value={emails} onChange={(event) => setEmails(event.target.value)} className="w-full rounded border border-[#384152] bg-[#14171D] p-2 text-sm" />
          <button disabled={busy} className="rounded bg-[#303846] px-3 py-2 text-sm disabled:opacity-50">Pozvat účty</button>
        </form>
        {message && <p role="status" className="text-sm text-[#C5CCD6]">{message}</p>}
      </section>
    </div>
  );
}
