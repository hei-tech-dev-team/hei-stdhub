import { useState } from "react";
import api from "../../api/axios";
import { useAuth } from "../../context/AuthContext";
import { LIMITS } from "../../../../shared/limits";

export default function DeactivateAccountCard() {
  const { logout } = useAuth();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api.post("/account/deactivation", { password });
      await logout();
    } catch (err) {
      setError(err.response?.data?.error || "Désactivation impossible. Réessayez.");
      setLoading(false);
    }
  };

  return (
    <div className="card p-5">
      <h2 className="field-label">Désactiver mon compte</h2>
      <p className="text-xs text-gray-500 mb-3">
        Votre profil disparaît de la recherche et des contacts, et vous êtes déconnecté partout. Vos messages et publications restent visibles. Pour revenir, il suffit de vous reconnecter.
      </p>
      {!open ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="w-full py-2.5 rounded-xl border border-red-200 text-red-600 text-sm font-medium hover:bg-red-50 transition-colors"
        >
          Désactiver mon compte
        </button>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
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
          {error && <p role="alert" className="text-xs text-[#B42318]">{error}</p>}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => { setOpen(false); setPassword(""); setError(""); }}
              className="flex-1 py-2.5 rounded-xl border border-gray-200 text-navy text-sm font-medium hover:bg-surface transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-sm font-medium hover:bg-red-700 transition-colors disabled:opacity-50"
            >
              Désactiver
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
