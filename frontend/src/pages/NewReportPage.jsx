import { useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowLeft,
  faPaperclip,
  faPaperPlane,
  faSpinner,
  faTimes,
  faTriangleExclamation,
} from "@fortawesome/free-solid-svg-icons";
import api from "../api/axios";
import Navbar from "../components/layout/Navbar";
import Sidebar from "../components/layout/Sidebar";
import AuthedImage from "../components/reports/AuthedImage";
import { LIMITS } from "../../../shared/limits";
import { CATEGORIES, formatReportDate } from "../utils/reportUi";
import { buildReportContext } from "../utils/reportContext";

const MAX_FILES = 3;
const MAX_SIZE = 10 * 1024 * 1024;

export default function NewReportPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const fileRef = useRef(null);
  const [category, setCategory] = useState("bug");
  const [description, setDescription] = useState("");
  const [attachments, setAttachments] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [showContext, setShowContext] = useState(true);
  const [context] = useState(() => {
    const origin = typeof location.state?.from === "string" ? location.state.from : location.pathname;
    return buildReportContext({ pathname: origin });
  });

  const handleFiles = async (event) => {
    const selected = [...(event.target.files || [])];
    event.target.value = "";
    if (!selected.length) return;
    setError("");
    if (attachments.length + selected.length > MAX_FILES) {
      setError("3 captures maximum.");
      return;
    }
    if (selected.some((file) => !file.type.startsWith("image/"))) {
      setError("Seules les images sont autorisées.");
      return;
    }
    if (selected.some((file) => file.size > MAX_SIZE)) {
      setError("Chaque image doit faire 10 Mo maximum.");
      return;
    }
    setUploading(true);
    try {
      const formData = new FormData();
      selected.forEach((file) => formData.append("files", file));
      const { data } = await api.post("/reports/attachments", formData);
      setAttachments((current) => [...current, ...data.attachments]);
    } catch (err) {
      setError(err.response?.data?.error || "Upload échoué.");
    } finally {
      setUploading(false);
    }
  };

  const removeAttachment = async (id) => {
    setError("");
    try {
      await api.delete(`/reports/attachments/${id}`);
      setAttachments((current) => current.filter((item) => item.id !== id));
    } catch (err) {
      setError(err.response?.data?.error || "Suppression impossible.");
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!description.trim()) {
      setError("Décrivez le problème.");
      return;
    }
    if (uploading) return;
    setSubmitting(true);
    setError("");
    try {
      const { data } = await api.post("/reports", {
        category,
        description: description.trim(),
        context,
        attachment_ids: attachments.map((item) => item.id),
      });
      navigate(`/reports/${data.report.id}`, { replace: true });
    } catch (err) {
      setError(err.response?.data?.error || "Envoi impossible.");
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-app bg-surface overflow-hidden">
      <Sidebar />
      <main className="flex-1 flex flex-col min-h-0 safe-x safe-bottom">
        <Navbar title="Signaler un problème" />
        <div className="flex-1 overflow-y-auto overflow-x-hidden pb-16 lg:pb-0">
          <div className="max-w-2xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
            <Link to="/reports" className="inline-flex items-center gap-2 text-sm text-navy/60 hover:text-navy mb-4">
              <FontAwesomeIcon icon={faArrowLeft} /> Mes signalements
            </Link>

            <form onSubmit={handleSubmit} className="space-y-4">
              {error && (
                <div role="alert" className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                  <FontAwesomeIcon icon={faTriangleExclamation} />
                  {error}
                </div>
              )}

              <div className="card p-5">
                <h1 className="text-lg font-bold text-navy mb-1">Décrivez le problème</h1>
                <p className="text-xs text-gray-400 mb-4">
                  Les signalements de sécurité sont traités uniquement par l'équipe de développement.
                </p>

                <label htmlFor="report-category" className="field-label">Catégorie</label>
                <select
                  id="report-category"
                  className="input-field mb-4"
                  value={category}
                  onChange={(event) => setCategory(event.target.value)}
                >
                  {CATEGORIES.map((item) => (
                    <option key={item.value} value={item.value}>{item.label}</option>
                  ))}
                </select>
                {category === "security" && (
                  <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                    Ce signalement sera marqué en priorité haute et restera visible uniquement des développeurs.
                  </div>
                )}

                <label htmlFor="report-description" className="field-label">Description</label>
                <textarea
                  id="report-description"
                  className="input-field min-h-36 resize-y"
                  maxLength={LIMITS.description}
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  placeholder="Que s'est-il passé ? Sur quel écran ?"
                  required
                />
                <p className="mt-1 text-right text-[11px] text-gray-400">
                  {description.length}/{LIMITS.description}
                </p>
              </div>

              <div className="card p-5">
                <div className="flex items-center justify-between gap-3 mb-3">
                  <div>
                    <h2 className="field-label mb-0">Captures d'écran</h2>
                    <p className="text-xs text-gray-400 mt-1">3 images maximum. Masquez mots de passe, jetons et messages privés.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => fileRef.current?.click()}
                    disabled={uploading || attachments.length >= MAX_FILES}
                    className="inline-flex items-center gap-2 rounded-xl border border-navy/15 px-3 py-2 text-xs font-medium text-navy hover:bg-surface disabled:opacity-50"
                  >
                    <FontAwesomeIcon icon={uploading ? faSpinner : faPaperclip} className={uploading ? "animate-spin" : ""} />
                    Ajouter
                  </button>
                  <input ref={fileRef} type="file" accept="image/*" multiple className="hidden" onChange={handleFiles} />
                </div>
                {attachments.length > 0 && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {attachments.map((item) => (
                      <div key={item.id} className="relative">
                        <AuthedImage id={item.id} className="w-full h-28" />
                        <button
                          type="button"
                          onClick={() => removeAttachment(item.id)}
                          aria-label="Supprimer la capture"
                          className="absolute top-1.5 right-1.5 w-7 h-7 rounded-full bg-white/90 text-red-600 shadow flex items-center justify-center"
                        >
                          <FontAwesomeIcon icon={faTimes} className="text-xs" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="card p-5">
                <button
                  type="button"
                  onClick={() => setShowContext((value) => !value)}
                  className="w-full flex items-center justify-between text-left"
                >
                  <div>
                    <h2 className="field-label mb-0">Informations techniques jointes</h2>
                    <p className="text-xs text-gray-400 mt-1">Jamais de jeton, mot de passe ou contenu de message.</p>
                  </div>
                  <span className="text-xs text-navy/60">{showContext ? "Masquer" : "Afficher"}</span>
                </button>
                {showContext && (
                  <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    <div><dt className="text-gray-400">Page</dt><dd className="font-medium text-navy break-all">{context.route}</dd></div>
                    <div><dt className="text-gray-400">Version</dt><dd className="font-medium text-navy">{context.app_version}</dd></div>
                    <div><dt className="text-gray-400">Navigateur / OS</dt><dd className="font-medium text-navy">{context.browser} · {context.os}</dd></div>
                    <div><dt className="text-gray-400">Date</dt><dd className="font-medium text-navy">{formatReportDate(context.time)}</dd></div>
                    <div className="sm:col-span-2"><dt className="text-gray-400">Dernière erreur</dt><dd className="font-medium text-navy break-all">{context.last_error_id || "Aucune erreur récente"}</dd></div>
                  </dl>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting || uploading}
                className="btn-primary w-full flex items-center justify-center gap-2 disabled:opacity-50"
              >
                <FontAwesomeIcon icon={submitting ? faSpinner : faPaperPlane} className={submitting ? "animate-spin" : ""} />
                {submitting ? "Envoi…" : "Envoyer le signalement"}
              </button>
            </form>
          </div>
        </div>
      </main>
    </div>
  );
}
