import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faExclamationTriangle } from "@fortawesome/free-solid-svg-icons";

export default function ConfirmModal({ open, title, message, confirmLabel, confirmColor, icon, onConfirm, onCancel }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 bg-navy/40 z-50 flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-white rounded-2xl border border-gray-100 shadow-modal p-6 w-full max-w-sm animate-slide-up">
        <div className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto mb-4 ${confirmColor === "red" ? "bg-red-50" : "bg-navy/10"}`}>
          <FontAwesomeIcon icon={icon || faExclamationTriangle} className={`text-xl ${confirmColor === "red" ? "text-red-500" : "text-navy"}`} />
        </div>
        <h3 className="font-semibold text-navy text-center text-base mb-2">{title}</h3>
        <p className="text-gray-400 text-sm text-center mb-6">{message}</p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="btn-primary flex-1"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`${confirmColor === "red" ? "btn-danger" : "btn-primary"} flex-1`}
          >
            {confirmLabel || "Confirmer"}
          </button>
        </div>
      </div>
    </div>
  );
}
