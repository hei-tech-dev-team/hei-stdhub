import { useState } from "react";
import api from "../api/axios";
import { useAuth } from "../context/AuthContext";

/** The only screen of an account waiting to be erased (#183): bring it back, or leave. */
export default function PendingDeletionPage() {
  const { user, logout } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const date = new Date(user.deletion_at).toLocaleDateString("fr-FR", { day: "numeric", month: "long", year: "numeric" });

  const handleCancel = async () => {
    setError("");
    setLoading(true);
    try {
      await api.post("/account/deletion/cancel");
      // A full reload also opens the live connection, refused until now.
      window.location.assign("/");
    } catch (err) {
      setError(err.response?.data?.error || "Annulation impossible. Réessayez.");
      setLoading(false);
    }
  };

  return (
    <main className="h-app bg-surface flex items-center justify-center p-4">
      <div className="card p-6 w-full max-w-md">
        <h1 className="text-lg font-semibold text-navy mb-2">Votre compte sera supprimé le {date}</h1>
        <p className="text-sm text-gray-500 mb-5">
          D'ici là, il est masqué et vous pouvez encore changer d'avis. Après cette date, vos données personnelles seront effacées pour toujours.
        </p>
        {error && <p role="alert" className="text-xs text-[#B42318] mb-3">{error}</p>}
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={handleCancel}
            disabled={loading}
            className="w-full py-2.5 rounded-xl bg-navy text-white text-sm font-medium hover:bg-navy-dark transition-colors disabled:opacity-50"
          >
            Garder mon compte
          </button>
          <button
            type="button"
            onClick={logout}
            className="w-full py-2.5 rounded-xl border border-gray-200 text-navy text-sm font-medium hover:bg-surface transition-colors"
          >
            Se déconnecter
          </button>
        </div>
      </div>
    </main>
  );
}
