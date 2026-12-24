import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faFlag, faMobileScreenButton } from "@fortawesome/free-solid-svg-icons";
import {
  hasMotionPermission,
  isShakeEnabled,
  needsMotionPermission,
  onShakeChange,
  requestMotionPermission,
  setShakeEnabled as saveShakeEnabled,
} from "../../utils/shake";

export default function ReportSettingsCard() {
  const [enabled, setEnabled] = useState(isShakeEnabled);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const refresh = () => setEnabled(isShakeEnabled());
    return onShakeChange(refresh);
  }, []);

  const active = enabled && hasMotionPermission();

  const handleToggle = async () => {
    setMessage("");
    if (active) {
      saveShakeEnabled(false);
      setEnabled(false);
      return;
    }
    setBusy(true);
    const granted = needsMotionPermission() && !hasMotionPermission()
      ? await requestMotionPermission()
      : true;
    setBusy(false);
    if (!granted) {
      setMessage("Autorisez l'accès aux mouvements pour activer la détection.");
      return;
    }
    saveShakeEnabled(true);
    setEnabled(true);
  };
  return (
    <div className="card p-5">
      <h2 className="field-label mb-3">Signalements</h2>
      <div className="flex flex-col gap-3">
        <Link
          to="/reports/new"
          state={{ from: "/profile" }}
          className="flex items-center gap-3 rounded-xl border border-gray-100 px-3 py-2.5 text-sm font-medium text-navy hover:bg-surface transition"
        >
          <FontAwesomeIcon icon={faFlag} className="text-gold" />
          Signaler un problème
        </Link>
        <Link
          to="/reports"
          className="flex items-center gap-3 rounded-xl border border-gray-100 px-3 py-2.5 text-sm font-medium text-navy hover:bg-surface transition"
        >
          <FontAwesomeIcon icon={faFlag} className="text-navy/50" />
          Mes signalements
        </Link>
        <div className="flex items-center justify-between gap-3 rounded-xl bg-surface/60 px-3 py-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <FontAwesomeIcon icon={faMobileScreenButton} className="text-navy/60" />
            <div className="min-w-0">
              <p className="text-sm font-medium text-navy">Secouer pour signaler</p>
              <p className="text-[11px] text-gray-400">
                {active ? "Activé sur cet appareil" : "Désactivé ou autorisation requise"}
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={enabled && active}
            aria-label="Secouer pour signaler un problème"
            onClick={handleToggle}
            disabled={busy}
            className={`relative w-11 h-6 rounded-full transition-colors shrink-0 ${
              enabled && active ? "bg-green-500" : "bg-gray-300"
            }`}
          >
            <span
              className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-white shadow transition-transform ${
                enabled && active ? "translate-x-5" : "translate-x-0"
              }`}
            />
          </button>
        </div>
        {message && <p className="text-xs text-red-600">{message}</p>}
      </div>
    </div>
  );
}
