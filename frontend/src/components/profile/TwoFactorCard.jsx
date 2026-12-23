import { useEffect, useRef, useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faSpinner, faTimes, faShieldHalved } from "@fortawesome/free-solid-svg-icons";
import { useAuth } from "../../context/AuthContext";
import { needsTwoFactor } from "../../../../shared/permissions";
import { LIMITS } from "../../../../shared/limits";

const PRIMARY = "w-full py-2.5 rounded-xl bg-navy text-white text-sm font-medium transition-colors hover:bg-navy-dark disabled:opacity-50";
const SECONDARY = "w-full py-2.5 rounded-xl border border-gray-200 text-navy text-sm font-medium transition-colors hover:bg-surface disabled:opacity-50";

// What each step asks for, and the button that sends it.
const FORMS = {
  setup: { submit: "Continuer" },
  enable: { submit: "Activer" },
  "recovery-codes": { submit: "Créer de nouveaux codes", help: "Vos anciens codes de secours ne fonctionneront plus." },
  disable: { submit: "Désactiver", help: "Votre mot de passe suffira de nouveau pour vous connecter." },
};

export default function TwoFactorCard() {
  const { user, setUser, twoFactor } = useAuth();
  const [step, setStep] = useState(null); // a key of FORMS, or null
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState(null);
  const [recoveryCodes, setRecoveryCodes] = useState(null);
  const [copied, setCopied] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const cardRef = useRef(null);

  // Sent here from a page that needs it: bring the card into view on small screens.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get("2fa") === "required")
      cardRef.current?.scrollIntoView({ block: "center" });
  }, []);

  const enabled = Boolean(user?.two_factor);
  const required = needsTwoFactor(user);
  const mandatory = needsTwoFactor({ role: user?.role, two_factor: false });

  const goTo = (next) => {
    setStep(next);
    setPassword("");
    setCode("");
    setError("");
    setCopied("");
    if (next !== "enable") setSetup(null);
  };

  const copy = async (text, what) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
    } catch {
      setError("Copie impossible, sélectionnez le texte.");
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      if (step === "setup") {
        const data = await twoFactor("setup", { password, ...(enabled && { code }) });
        const { renderSVG } = await import("uqr");
        const qr = `data:image/svg+xml,${encodeURIComponent(renderSVG(data.otpauth_url))}`;
        goTo("enable");
        setSetup({ ...data, qr });
        return;
      }
      const data = await twoFactor(step, step === "enable" ? { setup: setup.setup, code } : { code });
      if (data.user) setUser(data.user);
      if (data.recovery_codes) setRecoveryCodes(data.recovery_codes);
      goTo(null);
    } catch (err) {
      if (err.response?.data?.code === "SETUP_EXPIRED") goTo("setup");
      setCode("");
      setError(err.response?.data?.error || err.userMessage || "Action impossible, réessayez.");
    } finally {
      setLoading(false);
    }
  };

  const codesText = recoveryCodes?.join("\n");
  const asksCode = step === "enable" || enabled;

  return (
    <section ref={cardRef} id="two-factor" aria-labelledby="two-factor-title" className="card p-5">
      <h2 id="two-factor-title" className="field-label">Double authentification</h2>

      {required && !recoveryCodes && (
        <div role="alert" className="bg-amber-50 border border-amber-200 text-amber-800 text-sm px-4 py-3 rounded-xl mb-3">
          Votre rôle l'exige. Activez-la pour retrouver l'accès à l'administration.
        </div>
      )}
      {error && (
        <div role="alert" className="flex items-center gap-2 text-xs px-3 py-2 rounded-lg mb-3 bg-[#FEF3F2] border border-[#FECACA] text-[#B42318]">
          <FontAwesomeIcon icon={faTimes} className="text-xs shrink-0" />
          {error}
        </div>
      )}

      {recoveryCodes ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-navy">
            Gardez ces codes de secours hors de votre téléphone. Chacun remplace une fois le code de l'application. Ils ne seront plus affichés.
          </p>
          <ul className="grid grid-cols-2 gap-x-4 gap-y-1.5 p-3 rounded-xl bg-surface text-sm text-navy tabular-nums tracking-wide">
            {recoveryCodes.map((value) => <li key={value}>{value}</li>)}
          </ul>
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => copy(codesText, "codes")} className={SECONDARY}>
              {copied === "codes" ? "Copié" : "Copier"}
            </button>
            <a
              href={`data:text/plain;charset=utf-8,${encodeURIComponent(`Codes de secours HEI STDhub (${user?.ref})\n\n${codesText}\n`)}`}
              download="hei-stdhub-codes-de-secours.txt"
              className={`${SECONDARY} text-center`}
            >
              Télécharger
            </a>
          </div>
          <button type="button" onClick={() => { setRecoveryCodes(null); setCopied(""); }} className={PRIMARY}>
            J'ai gardé mes codes
          </button>
        </div>
      ) : step ? (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          {FORMS[step].help && <p className="text-xs text-gray-500">{FORMS[step].help}</p>}

          {setup && (
            <>
              <p className="text-sm text-navy">
                Scannez ce QR code avec une application d'authentification (Google Authenticator, Aegis, 2FAS…), puis entrez le code affiché.
              </p>
              <img src={setup.qr} alt="QR code à scanner avec l'application d'authentification" className="w-44 h-44 mx-auto" />
              <div className="text-xs text-gray-500">
                Sur ce téléphone ? Copiez la clé dans l'application :
                <button
                  type="button"
                  onClick={() => copy(setup.secret, "secret")}
                  aria-label="Copier la clé"
                  className="mt-1 w-full p-2 rounded-lg bg-surface text-navy text-left break-all hover:bg-gray-100"
                >
                  {setup.secret.match(/.{4}/g).join(" ")}
                  <span className="block font-medium mt-1">{copied === "secret" ? "Clé copiée" : "Copier la clé"}</span>
                </button>
              </div>
            </>
          )}

          {step === "setup" && (
            <label className="text-xs text-gray-500">
              Mot de passe
              <input
                type="password"
                autoFocus
                required
                autoComplete="current-password"
                maxLength={LIMITS.password}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input-field mt-1"
              />
            </label>
          )}
          {asksCode && (
            <label className="text-xs text-gray-500">
              {step === "enable" ? "Code à 6 chiffres" : "Code de l'application ou code de secours"}
              <input
                required
                autoFocus={step !== "setup"}
                autoComplete="one-time-code"
                inputMode={step === "enable" ? "numeric" : "text"}
                maxLength={LIMITS.twoFactorCode}
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="input-field mt-1 tracking-widest"
              />
            </label>
          )}

          <button type="submit" disabled={loading} className={PRIMARY}>
            {loading ? <FontAwesomeIcon icon={faSpinner} className="animate-spin" /> : FORMS[step].submit}
          </button>
          <button type="button" onClick={() => goTo(null)} disabled={loading} className={SECONDARY}>Annuler</button>
        </form>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex items-center gap-3">
            <div className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${enabled ? "bg-green-50 text-green-600" : "bg-surface text-gray-400"}`}>
              <FontAwesomeIcon icon={faShieldHalved} className="text-sm" />
            </div>
            <div className="min-w-0">
              <p className="text-navy font-medium text-sm">{enabled ? "Activée" : "Désactivée"}</p>
              <p className="text-gray-500 text-xs mt-0.5 leading-snug">
                {enabled
                  ? "Un code de votre téléphone est demandé à chaque connexion."
                  : "Protège votre compte même si quelqu'un connaît votre mot de passe."}
              </p>
            </div>
          </div>
          {enabled ? (
            <>
              <button type="button" onClick={() => goTo("setup")} className={SECONDARY}>Changer de téléphone</button>
              <button type="button" onClick={() => goTo("recovery-codes")} className={SECONDARY}>Nouveaux codes de secours</button>
              {!mandatory && (
                <button type="button" onClick={() => goTo("disable")} className="w-full py-2.5 rounded-xl border border-red-200 text-red-600 text-sm font-medium transition-colors hover:bg-red-50">
                  Désactiver
                </button>
              )}
            </>
          ) : (
            <button type="button" onClick={() => goTo("setup")} className={PRIMARY}>Activer</button>
          )}
        </div>
      )}
    </section>
  );
}
