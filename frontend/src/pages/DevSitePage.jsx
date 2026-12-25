import { useEffect, useState } from "react";
import api from "../api/axios";
import Navbar from "../components/layout/Navbar";
import Sidebar from "../components/layout/Sidebar";
import DevNav from "../components/dev/DevNav";
import ConfirmModal from "../components/ui/ConfirmModal";
import { LIMITS } from "../../../shared/limits";

const button = "px-4 py-2.5 rounded-xl text-sm font-medium transition-colors disabled:opacity-50";

function NoticeForm({ title, help, label, active, submitLabel, clearLabel, danger, busy, onSave, onClear }) {
  const [message, setMessage] = useState(active || "");
  return (
    <form
      className="card p-5 min-w-0 flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(message);
      }}
    >
      <h2 className="text-base font-semibold text-navy">{title}</h2>
      <p className="text-sm text-gray-500">{help}</p>
      <label className="text-xs text-gray-500">
        {label}
        <textarea value={message} onChange={(e) => setMessage(e.target.value)} rows={3} maxLength={LIMITS.siteNotice} className="input-field mt-1 resize-none" />
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={busy || !message.trim() || message.trim() === active} className={`${button} text-white ${danger ? "bg-red-600 hover:bg-red-700" : "bg-navy hover:bg-navy-dark"}`}>
          {active ? "Modifier" : submitLabel}
        </button>
        {active && (
          <button type="button" disabled={busy} onClick={onClear} className={`${button} border border-gray-200 bg-white text-navy hover:bg-navy/5`}>
            {clearLabel}
          </button>
        )}
      </div>
    </form>
  );
}

export default function DevSitePage() {
  const [notices, setNotices] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [toClose, setToClose] = useState(null);

  useEffect(() => {
    api.get("/site")
      .then(({ data }) => setNotices(data))
      .catch(() => setError("Impossible de lire les réglages."));
  }, []);

  const change = async (request) => {
    setBusy(true);
    setError("");
    try {
      const { data } = await request();
      setNotices(data);
      window.dispatchEvent(new CustomEvent("site:notices", { detail: data }));
    } catch (err) {
      setError(err.response?.data?.error || "Modification impossible.");
    } finally {
      setBusy(false);
    }
  };
  const save = (name, message) => change(() => api.put(`/dev/site/${name}`, { message }));
  const clear = (name) => change(() => api.delete(`/dev/site/${name}`));

  return (
    <div className="flex h-app bg-surface overflow-hidden">
      <Sidebar />
      <main className="flex-1 min-w-0 flex flex-col min-h-0 safe-x safe-bottom">
        <Navbar title="Console dev" />
        <div className="flex-1 overflow-y-auto overflow-x-hidden pb-16 lg:pb-0">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
            <DevNav />
            <h1 className="text-xl font-bold text-navy mb-4">Annonces et maintenance</h1>
            {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
            {notices && (
              <div className="grid md:grid-cols-2 gap-4 items-start">
                <NoticeForm
                  key={`announcement-${notices.announcement}`}
                  title="Annonce"
                  help="Affichée en haut du site, même sans être connecté."
                  label="Texte de l'annonce"
                  active={notices.announcement}
                  submitLabel="Publier"
                  clearLabel="Retirer"
                  busy={busy}
                  onSave={(message) => save("announcement", message)}
                  onClear={() => clear("announcement")}
                />
                <NoticeForm
                  key={`maintenance-${notices.maintenance}`}
                  title="Mode maintenance"
                  help="Les membres et les admins ne voient plus que ce message. Les devs gardent l'accès, par la page /login."
                  label="Message de maintenance"
                  active={notices.maintenance}
                  submitLabel="Fermer le site"
                  clearLabel="Rouvrir le site"
                  danger
                  busy={busy}
                  onSave={(message) => (notices.maintenance ? save("maintenance", message) : setToClose(message))}
                  onClear={() => clear("maintenance")}
                />
              </div>
            )}
          </div>
        </div>
      </main>
      <ConfirmModal
        open={toClose !== null}
        title="Fermer le site ?"
        message="Tous les membres et les admins perdent l'accès jusqu'à ce qu'un dev le rouvre."
        confirmLabel="Fermer"
        confirmColor="red"
        onConfirm={() => {
          save("maintenance", toClose);
          setToClose(null);
        }}
        onCancel={() => setToClose(null)}
      />
    </div>
  );
}
