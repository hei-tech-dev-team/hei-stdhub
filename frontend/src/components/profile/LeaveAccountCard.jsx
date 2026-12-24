import { useState } from "react";
import api from "../../api/axios";
import { useAuth } from "../../context/AuthContext";
import { LIMITS } from "../../../../shared/limits";

const ACTIONS = {
  deactivation: {
    title: "Désactiver mon compte",
    submit: "Désactiver",
    help: "Votre profil est masqué et vous êtes déconnecté partout. Vos messages et publications restent visibles. Pour revenir, il suffit de vous reconnecter.",
  },
  deletion: {
    title: "Supprimer mon compte",
    submit: "Supprimer",
    help: "Votre compte est masqué tout de suite. Vous avez 30 jours pour changer d'avis en vous reconnectant. Ensuite, vos données personnelles sont effacées pour toujours ; vos messages, publications et supports de cours restent, signés « Compte supprimé ».",
  },
};

export default function LeaveAccountCard() {
  const { logout } = useAuth();
  const [action, setAction] = useState(null); // a key of ACTIONS, or null
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await api.post(`/account/${action}`, { password });
      await logout();
    } catch (err) {
      setError(err.response?.data?.error || "Action impossible. Réessayez.");
      setLoading(false);
    }
  };

  return (
    <div className="card p-5">
      <h2 className="field-label">Quitter STDhub</h2>
      {!action ? (
        <div className="flex flex-col gap-2">
          {Object.entries(ACTIONS).map(([key, { title }]) => (
            <button
              key={key}
              type="button"
              onClick={() => setAction(key)}
              className="w-full py-2.5 rounded-xl border border-red-200 text-red-600 text-sm font-medium hover:bg-red-50 transition-colors"
            >
              {title}
            </button>
          ))}
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <p className="text-sm font-medium text-navy">{ACTIONS[action].title}</p>
          <p className="text-xs text-gray-500">{ACTIONS[action].help}</p>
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
              onClick={() => { setAction(null); setPassword(""); setError(""); }}
              className="flex-1 py-2.5 rounded-xl border border-gray-200 text-navy text-sm font-medium hover:bg-surface transition-colors"
            >
              Annuler
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-1 py-2.5 rounded-xl bg-red-600 text-white text-sm font-medium hover:bg-red-700 transition-colors disabled:opacity-50"
            >
              {ACTIONS[action].submit}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
