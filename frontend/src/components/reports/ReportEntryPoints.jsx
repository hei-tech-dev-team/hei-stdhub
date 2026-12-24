import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faEllipsis, faFlag, faList, faXmark } from "@fortawesome/free-solid-svg-icons";
import { useAuth } from "../../context/AuthContext";
import { can } from "../../../../shared/permissions";
import {
  createShakeDetector,
  hasMotionPermission,
  isEditableTarget,
  isShakeEnabled,
  onShakeChange,
} from "../../utils/shake";

export default function ReportEntryPoints() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [menuOpen, setMenuOpen] = useState(false);
  const [shakePrompt, setShakePrompt] = useState(false);
  const [enabled, setEnabled] = useState(isShakeEnabled);
  const [permissionVersion, setPermissionVersion] = useState(0);
  const menuOpenRef = useRef(menuOpen);
  menuOpenRef.current = menuOpen;
  const originRef = useRef(location.pathname);
  originRef.current = location.pathname;

  useEffect(() => {
    const refresh = () => {
      setEnabled(isShakeEnabled());
      setPermissionVersion((value) => value + 1);
    };
    return onShakeChange(refresh);
  }, []);

  useEffect(() => {
    if (!menuOpen && !shakePrompt) return undefined;
    const onKeyDown = (event) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        setShakePrompt(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [menuOpen, shakePrompt]);

  useEffect(() => {
    if (!user || !enabled || !hasMotionPermission()) return undefined;
    const detector = createShakeDetector();
    const handler = (event) => {
      if (document.hidden || menuOpenRef.current) return;
      if (location.pathname === "/reports/new") return;
      if (isEditableTarget(event.target) || isEditableTarget(document.activeElement)) return;
      if (detector(event.accelerationIncludingGravity)) setShakePrompt(true);
    };
    window.addEventListener("devicemotion", handler);
    return () => window.removeEventListener("devicemotion", handler);
  }, [user, enabled, permissionVersion, location.pathname]);

  if (!user) return null;

  const go = (path) => {
    setMenuOpen(false);
    navigate(path);
  };
  const goToNewReport = () => {
    setMenuOpen(false);
    navigate("/reports/new", { state: { from: originRef.current } });
  };

  return (
    <>
      <button
        type="button"
        aria-label="Plus d'options"
        title="Plus d'options"
        onClick={() => setMenuOpen(true)}
        className="fixed right-3 bottom-[calc(env(safe-area-inset-bottom,0px)+5.2rem)] lg:bottom-6 z-40
                   w-10 h-10 rounded-full bg-white text-navy border border-gray-200 shadow-lg
                   flex items-center justify-center hover:border-gold transition"
      >
        <FontAwesomeIcon icon={faEllipsis} />
      </button>

      {menuOpen && (
        <div className="fixed inset-0 z-[60] bg-navy/40 flex items-end sm:items-center justify-center p-3" onClick={() => setMenuOpen(false)}>
          <div role="dialog" aria-modal="true" aria-label="Options" className="bg-white rounded-2xl shadow-modal w-full max-w-sm p-4" onClick={(event) => event.stopPropagation()}>
            <div className="flex items-center justify-between mb-3">
              <h2 className="font-semibold text-navy">Options</h2>
              <button type="button" onClick={() => setMenuOpen(false)} aria-label="Fermer" className="w-8 h-8 rounded-lg text-gray-400 hover:bg-surface">
                <FontAwesomeIcon icon={faXmark} />
              </button>
            </div>
            <div className="flex flex-col gap-2">
              <button type="button" onClick={goToNewReport} className="flex items-center gap-3 rounded-xl border border-gray-100 px-3 py-3 text-left text-sm font-medium text-navy hover:bg-surface">
                <FontAwesomeIcon icon={faFlag} className="text-gold" />
                Signaler un problème
              </button>
              <button type="button" onClick={() => go("/reports")} className="flex items-center gap-3 rounded-xl border border-gray-100 px-3 py-3 text-left text-sm font-medium text-navy hover:bg-surface">
                <FontAwesomeIcon icon={faList} className="text-navy/60" />
                Mes signalements
              </button>
              {can(user, "report:manage", "report") && (
                <button type="button" onClick={() => go("/dev/reports")} className="flex items-center gap-3 rounded-xl border border-gray-100 px-3 py-3 text-left text-sm font-medium text-navy hover:bg-surface">
                  <FontAwesomeIcon icon={faList} className="text-navy/60" />
                  Console signalements
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {shakePrompt && (
        <div className="fixed inset-0 z-[60] bg-navy/40 flex items-end sm:items-center justify-center p-3" onClick={() => setShakePrompt(false)}>
          <div role="dialog" aria-modal="true" aria-label="Signaler un problème" className="bg-white rounded-2xl shadow-modal w-full max-w-sm p-5" onClick={(event) => event.stopPropagation()}>
            <div className="w-11 h-11 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center mb-3">
              <FontAwesomeIcon icon={faFlag} />
            </div>
            <h2 className="font-semibold text-navy mb-1">Signaler un problème ?</h2>
            <p className="text-sm text-gray-500 mb-5">Vous avez secoué votre appareil. Ouvrir le formulaire de signalement ?</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setShakePrompt(false)} className="flex-1 py-2.5 rounded-xl border border-gray-200 text-navy text-sm font-medium hover:bg-surface">
                Annuler
              </button>
              <button
                type="button"
                onClick={() => {
                  setShakePrompt(false);
                  navigate("/reports/new?source=shake", { state: { from: originRef.current } });
                }}
                className="btn-primary flex-1"
              >
                Signaler
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
