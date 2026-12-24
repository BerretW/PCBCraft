import { useState, type FormEvent } from 'react';
import { ArrowRight, Check, Copy, ExternalLink, LockKeyhole } from 'lucide-react';
import { setupAdmin, type AuthUser } from '../services/backend';

const steps = ['Adresa', 'GitHub', 'Správce'];
const field = 'mt-1.5 block w-full rounded-md border border-[#425066] bg-[#101721] px-3 py-2.5 text-white focus:border-sky-400 focus:outline-none';

function CopyAddress({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return <div>
    <div className="mb-1 text-xs text-slate-400">{label}</div>
    <div className="flex items-center gap-2 rounded-md border border-[#354357] bg-[#101721] p-2.5">
      <code className="flex-1 select-all break-all text-sky-200">{value}</code>
      <button type="button" aria-label={'Kopírovat ' + label} className="p-1 text-sky-300" onClick={async event => {
        const node = event.currentTarget.previousElementSibling;
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        } catch { if (node) window.getSelection()?.selectAllChildren(node); }
      }}>{copied ? <Check size={17} /> : <Copy size={17} />}</button>
    </div>
  </div>;
}

export function SetupWizard({ codeRequired, onAuthenticated }: {
  codeRequired: boolean; onAuthenticated: (user: AuthUser) => Promise<void>;
}) {
  const [step, setStep] = useState(0);
  const [confirmOrigin, confirm] = useState(false);
  const [setupCode, setCode] = useState('');
  const [githubClientId, setId] = useState('');
  const [githubClientSecret, setSecret] = useState('');
  const [displayName, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const publicUrl = window.location.origin;
  const secure = location.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || !secure || !confirmOrigin) return;
    setError('');
    if (step < 2) { setStep(step + 1); return; }
    setBusy(true);
    try {
      const user = await setupAdmin({
        publicUrl, confirmOrigin, setupCode: setupCode.trim(), githubClientId: githubClientId.trim(),
        githubClientSecret: githubClientSecret.trim(), displayName, email, password,
      });
      setSecret('');
      setPassword('');
      setCode('');
      await onAuthenticated(user);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Instalaci se nepodařilo dokončit.');
    } finally { setBusy(false); }
  }

  return <main className="fixed inset-0 overflow-y-auto bg-[#10151e] px-4 py-8 text-sm text-slate-200">
    <section className="mx-auto max-w-xl rounded-2xl border border-[#344155] bg-[#1a2230] p-5 shadow-xl sm:p-8">
      <div className="flex items-center justify-between text-xs font-semibold tracking-widest text-sky-300">
        <span>PCBCRAFT</span><span>KROK {step + 1} / 3</span>
      </div>
      <ol className="my-6 flex gap-2">{steps.map((name, i) =>
        <li key={name} aria-current={i === step ? 'step' : undefined}
          className={'flex-1 border-t-2 pt-2 ' + (i <= step ? 'border-sky-400 text-white' : 'border-slate-600 text-slate-400')}>{name}</li>)}</ol>
      <form onSubmit={submit} className="space-y-5">
        <h1 className="text-xl font-semibold text-white">{['Potvrďte adresu PCBCraftu', 'Připojte GitHub OAuth App', 'Nastavení správce'][step]}</h1>
        {step === 0 && <>
          <p>Adresa vychází z prohlížeče. Pokud má aplikace běžet na jiné doméně, otevřete ji na cílové adrese a pokračujte tam.</p>
          <CopyAddress label="Adresa instalace" value={publicUrl} />
          {!secure ? <p role="alert" className="text-amber-300">Pro vzdálenou instalaci použijte HTTPS. Lokálně lze použít http://localhost:3004.</p> : <>
            {codeRequired && <label className="block">Instalační kód ze serveru
              <input className={field} type="password" autoComplete="off" required pattern="[a-f0-9]{32}" maxLength={32}
                value={setupCode} onChange={e => setCode(e.target.value.trim())} />
              <span className="mt-2 block text-xs text-slate-400">Kód najdete v kontejneru app v souboru /tmp/pcbcraft-setup-code. Při restartu se změní.</span>
            </label>}
            <label className="flex items-center gap-3"><input type="checkbox" required checked={confirmOrigin} onChange={e => confirm(e.target.checked)} />
              Potvrzuji adresu instalace</label>
          </>}
        </>}
        {step === 1 && <>
          <p>Vytvořte OAuth aplikaci pro tuto instalaci. Do formuláře na GitHubu zkopírujte obě adresy. Poté vygenerujte Client Secret.</p>
          <CopyAddress label="Homepage URL" value={publicUrl} />
          <CopyAddress label="Authorization callback URL" value={publicUrl + '/auth/github/callback'} />
          <a className="inline-flex items-center gap-2 text-sky-300 underline" href="https://github.com/settings/applications/new" target="_blank" rel="noopener noreferrer">
            Vytvořit OAuth App na GitHubu <ExternalLink size={15} /></a>
          <label className="block">GitHub Client ID
            <input className={field} required autoComplete="off" pattern="[a-zA-Z0-9._\-]{8,128}" maxLength={128}
              value={githubClientId} onChange={e => setId(e.target.value.trim())} /></label>
          <label className="block">GitHub Client Secret
            <input className={field} required type="password" autoComplete="off" minLength={16} maxLength={256}
              value={githubClientSecret} onChange={e => setSecret(e.target.value.trim())} /></label>
          <p className="text-xs text-slate-400">Použijte údaje OAuth App, nikoli osobní token. Tajemství se uloží šifrovaně na serveru.</p>
        </>}
        {step === 2 && <>
          <p>Vytvořte místní účet správce. Při převodu existujícího účtu použijte jeho e-mail a současné heslo.</p>
          <label className="block">Jméno<input className={field} required maxLength={120} autoComplete="name" value={displayName} onChange={e => setName(e.target.value)} /></label>
          <label className="block">E-mail<input className={field} required type="email" maxLength={254} autoComplete="email" value={email} onChange={e => setEmail(e.target.value)} /></label>
          <label className="block">Heslo (alespoň 12 znaků)<input className={field} required type="password" minLength={12} maxLength={256} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></label>
        </>}
        {error && <p role="alert" className="text-red-300">{error}</p>}
        <div className="flex justify-between gap-4 pt-1">
          {step > 0 && <button type="button" disabled={busy} className="px-3" onClick={() => { setStep(step - 1); setError(''); }}>Zpět</button>}
          <button type="submit" disabled={busy || !secure || !confirmOrigin} className="ml-auto inline-flex items-center gap-2 rounded-md bg-blue-600 px-5 py-2.5 font-medium text-white hover:bg-blue-500 disabled:opacity-50">
            {step < 2 ? <>Pokračovat <ArrowRight size={16} /></> : <><LockKeyhole size={16} />{busy ? 'Ukládám…' : 'Dokončit instalaci'}</>}
          </button>
        </div>
      </form>
    </section>
  </main>;
}
