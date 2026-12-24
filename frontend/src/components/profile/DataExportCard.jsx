import { useState } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faDownload, faSpinner } from "@fortawesome/free-solid-svg-icons";
import api from "../../api/axios";
import { useAuth } from "../../context/AuthContext";
import { LIMITS } from "../../../../shared/limits";

export default function DataExportCard() {
  const { user } = useAuth();
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setDone(false);
    setLoading(true);
    try {
      const { data } = await api.post("/account/export", { password });
      const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = `stdhub-${user.ref}.json`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setPassword("");
      setDone(true);
    } catch (err) {
      setError(err.response?.data?.error || "Téléchargement impossible. Réessayez.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="card p-5">
      <h2 className="field-label">Télécharger mes données</h2>
      <p className="text-xs text-gray-500 mb-3">
        Un fichier JSON avec votre profil, vos publications, vos messages et vos signalements. Il contient vos conversations privées : gardez-le pour vous.
      </p>
      <form onSubmit={handleSubmit} className="flex flex-col gap-3">
        <label className="text-xs text-gray-500">
          Mot de passe
          <input
            type="password"
            required
            autoComplete="current-password"
            maxLength={LIMITS.password}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="input-field mt-1"
          />
        </label>
        {error && <p role="alert" className="text-xs text-[#B42318]">{error}</p>}
        {done && <p role="status" className="text-xs text-green-700">Fichier téléchargé.</p>}
        <button
          type="submit"
          disabled={loading}
          className="w-full py-2.5 rounded-xl bg-navy text-white text-sm font-medium transition-colors hover:bg-navy-dark disabled:opacity-50 flex items-center justify-center gap-2"
        >
          <FontAwesomeIcon icon={loading ? faSpinner : faDownload} className={loading ? "animate-spin" : ""} /> Télécharger
        </button>
      </form>
    </div>
  );
}
