import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../context/AuthContext";
import { setStepUpHandler } from "../../api/stepUp";
import { LIMITS } from "../../../../shared/limits";

/** Asks for a 2FA code before a sensitive action, which then resumes (#131). */
export default function StepUpDialog() {
  const { twoFactor } = useAuth();
  const dialogRef = useRef(null);
  const resolveRef = useRef(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setStepUpHandler(
      () =>
        new Promise((resolve) => {
          resolveRef.current = resolve;
          setCode("");
          setError("");
          dialogRef.current.showModal();
        }),
    );
    return () => {
      setStepUpHandler(null);
      resolveRef.current?.(false);
    };
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      await twoFactor("step-up", { code });
      resolveRef.current(true);
      dialogRef.current.close();
    } catch (err) {
      setCode("");
      setError(err.response?.data?.error || err.userMessage || "Vérification impossible, réessayez.");
    } finally {
      setLoading(false);
    }
  };

  return (
    // Escape and "Annuler" both end in onClose; after a success the promise is already settled.
    <dialog
      ref={dialogRef}
      onClose={() => resolveRef.current?.(false)}
      aria-labelledby="step-up-title"
      className="m-auto w-[calc(100%-2rem)] max-w-sm rounded-2xl p-6 shadow-modal backdrop:bg-black/50"
    >
      <h2 id="step-up-title" className="font-bold text-navy text-base">Confirmez que c'est vous</h2>
      <p className="text-sm text-gray-500 mt-1 mb-4">
        Cette action est sensible. Entrez un code de votre application ou un code de secours.
      </p>
      {error && (
        <p role="alert" className="text-xs px-3 py-2 rounded-lg mb-3 bg-[#FEF3F2] border border-[#FECACA] text-[#B42318]">{error}</p>
      )}
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <label className="text-xs text-gray-500">
          Code
          <input
            required
            autoFocus
            autoComplete="one-time-code"
            maxLength={LIMITS.twoFactorCode}
            value={code}
            onChange={(e) => setCode(e.target.value)}
            className="input-field mt-1 tracking-widest"
          />
        </label>
        <button type="submit" disabled={loading} className="w-full py-2.5 rounded-xl bg-navy text-white text-sm font-medium transition-colors hover:bg-navy-dark disabled:opacity-50">
          {loading ? "Vérification..." : "Confirmer"}
        </button>
        <button type="button" onClick={() => dialogRef.current.close()} className="w-full py-2.5 rounded-xl border border-gray-200 text-navy text-sm font-medium transition-colors hover:bg-surface">
          Annuler
        </button>
      </form>
    </dialog>
  );
}
