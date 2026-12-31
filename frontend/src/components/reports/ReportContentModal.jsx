import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import api from "../../api/axios";
import { LIMITS } from "../../../../shared/limits";

const COPY = {
  post: { title: "Signaler cette publication", note: "Les admins verront la publication, votre motif et votre référence." },
  message: { title: "Signaler ce message", note: "Les admins verront ce message, votre motif et votre référence, mais pas le reste de la conversation." },
  user: { title: "Signaler ce membre", note: "Les admins verront votre motif et votre référence." },
};

export default function ReportContentModal({ kind, id, onClose }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const { title, note } = COPY[kind];

  useEffect(() => {
    const onKeyDown = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const send = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.post("/moderation/reports", { kind, target_id: id, reason });
      setSent(true);
    } catch (err) {
      setError(err.response?.data?.error || "Envoi impossible. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  // In the body: a card or a chat bubble must not clip the dialog.
  return createPortal(
    <div className="fixed inset-0 z-[60] bg-navy/40 flex items-end sm:items-center justify-center p-3" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="bg-white rounded-2xl shadow-modal w-full max-w-md p-5" onClick={(e) => e.stopPropagation()}>
        {sent ? (
          <>
            <h2 className="font-semibold text-navy">Signalement envoyé</h2>
            <p role="status" className="mt-2 mb-5 text-sm text-gray-600">Les admins vont l'examiner. La personne concernée n'est pas prévenue.</p>
            <button type="button" autoFocus onClick={onClose} className="btn-primary w-full">Fermer</button>
          </>
        ) : (
          <form onSubmit={send}>
            <h2 className="font-semibold text-navy">{title}</h2>
            <p className="mt-2 text-sm text-gray-600">{note}</p>
            <label className="mt-4 block text-sm font-medium text-navy">
              Motif
              <textarea autoFocus required rows={3} maxLength={LIMITS.moderationReason} value={reason} onChange={(e) => setReason(e.target.value)} className="input-field mt-1 resize-none font-normal" />
            </label>
            {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
            <div className="mt-4 flex gap-2">
              <button type="button" onClick={onClose} className="flex-1 py-2.5 rounded-xl border border-gray-200 text-navy text-sm font-medium hover:bg-surface transition-colors">Annuler</button>
              <button type="submit" disabled={busy || !reason.trim()} className="btn-primary flex-1 disabled:opacity-50">{busy ? "Envoi…" : "Signaler"}</button>
            </div>
          </form>
        )}
      </div>
    </div>,
    document.body,
  );
}
