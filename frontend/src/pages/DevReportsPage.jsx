import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faLock, faPaperPlane, faSpinner, faTriangleExclamation } from "@fortawesome/free-solid-svg-icons";
import api from "../api/axios";
import { getSocket } from "../socket";
import Navbar from "../components/layout/Navbar";
import Sidebar from "../components/layout/Sidebar";
import DevNav from "../components/dev/DevNav";
import AuthedImage from "../components/reports/AuthedImage";
import { LIMITS } from "../../../shared/limits";
import {
  CATEGORIES,
  CATEGORY_LABELS,
  PRIORITY_BADGES,
  PRIORITY_LABELS,
  STATUS_BADGES,
  STATUS_LABELS,
  formatReportDate,
} from "../utils/reportUi";

const PRIORITY_OPTIONS = [
  { value: "low", label: "Basse" },
  { value: "normal", label: "Normale" },
  { value: "high", label: "Haute" },
  { value: "urgent", label: "Urgente" },
];

export default function DevReportsPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const [filters, setFilters] = useState({ status: "", category: "", priority: "", assignee: "" });
  const [reports, setReports] = useState([]);
  const [detail, setDetail] = useState(null);
  const [assignees, setAssignees] = useState([]);
  const [loadingList, setLoadingList] = useState(true);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [error, setError] = useState("");
  const [reply, setReply] = useState("");
  const [includeLinked, setIncludeLinked] = useState(true);
  const [note, setNote] = useState("");
  const [github, setGithub] = useState("");
  const [canonicalId, setCanonicalId] = useState("");
  const [busy, setBusy] = useState(false);

  const loadList = useCallback(async () => {
    try {
      const params = new URLSearchParams({ limit: "100" });
      Object.entries(filters).forEach(([key, value]) => {
        if (value) params.set(key, value);
      });
      const { data } = await api.get(`/dev/reports?${params.toString()}`);
      setReports(data.reports || []);
    } catch (err) {
      setError(err.response?.data?.error || "Impossible de charger la console.");
    } finally {
      setLoadingList(false);
    }
  }, [filters]);

  const loadDetail = useCallback(async () => {
    if (!id) {
      setDetail(null);
      return;
    }
    setLoadingDetail(true);
    try {
      const { data } = await api.get(`/dev/reports/${id}`);
      setDetail(data);
      setGithub(data.report.github_issue_url || "");
      setError("");
    } catch (err) {
      setDetail(null);
      setError(err.response?.data?.error || "Signalement introuvable.");
    } finally {
      setLoadingDetail(false);
    }
  }, [id]);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    loadDetail();
  }, [loadDetail]);

  useEffect(() => {
    api.get("/dev/reports/assignees").then(({ data }) => setAssignees(data.assignees || [])).catch(() => {});
  }, []);

  useEffect(() => {
    let active = true;
    let socket;
    const handleUpdate = () => {
      loadList();
      loadDetail();
    };
    getSocket()
      .then((connected) => {
        if (!active) return;
        socket = connected;
        socket.on("report:updated", handleUpdate);
      })
      .catch(() => {});
    return () => {
      active = false;
      socket?.off("report:updated", handleUpdate);
    };
  }, [loadList, loadDetail]);

  const run = async (action) => {
    setBusy(true);
    setError("");
    try {
      await action();
      await loadDetail();
      await loadList();
      return true;
    } catch (err) {
      setError(err.response?.data?.error || "Action impossible.");
      return false;
    } finally {
      setBusy(false);
    }
  };

  const patch = (fields) => run(() => api.patch(`/dev/reports/${id}`, fields));

  const submitReply = async (event) => {
    event.preventDefault();
    if (!reply.trim()) return;
    const ok = await run(() => api.post(`/dev/reports/${id}/messages`, {
      body: reply.trim(),
      include_linked: includeLinked,
    }));
    if (ok) setReply("");
  };

  const submitNote = async (event) => {
    event.preventDefault();
    if (!note.trim()) return;
    const ok = await run(() => api.post(`/dev/reports/${id}/notes`, { body: note.trim() }));
    if (ok) setNote("");
  };

  const submitMerge = async (event) => {
    event.preventDefault();
    if (!canonicalId) return;
    const target = canonicalId;
    const ok = await run(() => api.post(`/dev/reports/${id}/merge`, { canonical_id: target }));
    if (ok) navigate(`/dev/reports/${target}`);
  };

  const report = detail?.report;
  const mergeCandidates = reports.filter(
    (item) => item.id !== id && (!report || (item.category === "security") === (report.category === "security")),
  );

  return (
    <div className="flex h-app bg-surface overflow-hidden">
      <Sidebar />
      <main className="flex-1 flex flex-col min-h-0 safe-x safe-bottom">
        <Navbar title="Console signalements" />
        <div className="flex-1 overflow-y-auto overflow-x-hidden pb-16 lg:pb-0">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
            <DevNav />
            <div className="mb-4">
              <h1 className="text-xl font-bold text-navy">Signalements</h1>
              <p className="text-sm text-gray-400">Inbox développeur — visible uniquement par les développeurs.</p>
            </div>

            {error && (
              <div role="alert" className="mb-4 flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                <FontAwesomeIcon icon={faTriangleExclamation} /> {error}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-4 items-start">
              <section className="card p-4">
                <div className="grid grid-cols-2 gap-2 mb-3">
                  <select aria-label="Filtrer par statut" className="input-field text-xs" value={filters.status} onChange={(e) => setFilters((p) => ({ ...p, status: e.target.value }))}>
                    <option value="">Tous les statuts</option>
                    {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <select aria-label="Filtrer par catégorie" className="input-field text-xs" value={filters.category} onChange={(e) => setFilters((p) => ({ ...p, category: e.target.value }))}>
                    <option value="">Toutes catégories</option>
                    {CATEGORIES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                  <select aria-label="Filtrer par priorité" className="input-field text-xs" value={filters.priority} onChange={(e) => setFilters((p) => ({ ...p, priority: e.target.value }))}>
                    <option value="">Toutes priorités</option>
                    {PRIORITY_OPTIONS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
                  </select>
                  <select aria-label="Filtrer par assigné" className="input-field text-xs" value={filters.assignee} onChange={(e) => setFilters((p) => ({ ...p, assignee: e.target.value }))}>
                    <option value="">Tous les devs</option>
                    <option value="me">Moi</option>
                    <option value="unassigned">Non assignés</option>
                    {assignees.map((dev) => <option key={dev.id} value={dev.id}>{dev.pseudo || dev.ref}</option>)}
                  </select>
                </div>

                {loadingList ? (
                  <div className="py-10 text-center text-navy/40"><FontAwesomeIcon icon={faSpinner} className="animate-spin" /></div>
                ) : reports.length === 0 ? (
                  <p className="text-sm text-gray-400 py-6 text-center">Aucun signalement.</p>
                ) : (
                  <div className="space-y-2 max-h-[70vh] overflow-y-auto pr-1">
                    {reports.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => navigate(`/dev/reports/${item.id}`)}
                        className={`w-full text-left rounded-xl border p-3 transition ${
                          item.id === id ? "border-navy bg-navy/5" : "border-gray-100 hover:border-gold/50"
                        }`}
                      >
                        <div className="flex items-center gap-2 flex-wrap mb-1">
                          <span className={`text-[10px] px-2 py-0.5 rounded-full border ${PRIORITY_BADGES[item.priority]}`}>
                            {PRIORITY_LABELS[item.priority] || item.priority}
                          </span>
                          <span className={`text-[10px] px-2 py-0.5 rounded-full border ${STATUS_BADGES[item.status]}`}>
                            {STATUS_LABELS[item.status]}
                          </span>
                          {item.category === "security" && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">Sécurité</span>
                          )}
                          {item.duplicates_count > 0 && (
                            <span className="text-[10px] text-purple-700">+{item.duplicates_count} doublon{item.duplicates_count > 1 ? "s" : ""}</span>
                          )}
                        </div>
                        <p className="text-xs font-medium text-navy line-clamp-2">{item.excerpt}</p>
                        <p className="text-[10px] text-gray-400 mt-1">
                          {item.reporter_pseudo || item.reporter_ref} · {formatReportDate(item.updated_at)}
                          {item.assignee_pseudo ? ` · ${item.assignee_pseudo}` : ""}
                        </p>
                      </button>
                    ))}
                  </div>
                )}
              </section>

              <section className="min-w-0">
                {!id ? (
                  <div className="card p-10 text-center text-sm text-gray-400">Sélectionnez un signalement dans l'inbox.</div>
                ) : loadingDetail && !detail ? (
                  <div className="card p-10 text-center text-navy/40"><FontAwesomeIcon icon={faSpinner} className="animate-spin" /></div>
                ) : detail && report ? (
                  <div className="space-y-4">
                    <div className="card p-5">
                      <div className="flex items-center gap-2 flex-wrap mb-2">
                        <span className="text-xs font-medium text-navy/60">{CATEGORY_LABELS[report.category]}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full border ${STATUS_BADGES[report.status]}`}>{STATUS_LABELS[report.status]}</span>
                        <span className={`text-[10px] px-2 py-0.5 rounded-full border ${PRIORITY_BADGES[report.priority]}`}>{PRIORITY_LABELS[report.priority]}</span>
                        {report.category === "security" && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-red-50 text-red-700 border border-red-200">Sécurité · dev uniquement</span>
                        )}
                      </div>
                      <h2 className="text-lg font-bold text-navy">{report.title || "Signalement"}</h2>
                      <p className="text-xs text-gray-400 mt-1">
                        {report.reporter_pseudo} ({report.reporter_ref}) · {report.reporter_role} · {formatReportDate(report.created_at)}
                        {report.assignee_pseudo ? ` · Assigné à ${report.assignee_pseudo}` : " · Non assigné"}
                      </p>
                      {report.duplicate_of_id && (
                        <div className="mt-3 rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-xs text-purple-800">
                          Ce signalement est un doublon.{" "}
                          <Link to={`/dev/reports/${report.canonical_id}`} className="underline font-medium">Ouvrir le signalement d'origine</Link>
                        </div>
                      )}
                      {!report.duplicate_of_id && detail.duplicates?.length > 0 && (
                        <div className="mt-3 rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-xs text-purple-800">
                          Doublons regroupés : {detail.duplicates.map((dup) => (
                            <Link key={dup.id} to={`/dev/reports/${dup.id}`} className="underline mr-2">{dup.reporter_pseudo || dup.reporter_ref}</Link>
                          ))}
                        </div>
                      )}

                      <p className="text-sm text-navy whitespace-pre-wrap leading-relaxed mt-4">{report.description}</p>
                      {detail.attachments?.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
                          {detail.attachments.map((item) => <AuthedImage key={item.id} id={item.id} className="w-full" />)}
                        </div>
                      )}

                      <dl className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs">
                        <div><dt className="text-gray-400">Page</dt><dd className="font-medium text-navy break-all">{report.context?.route || "—"}</dd></div>
                        <div><dt className="text-gray-400">Version</dt><dd className="font-medium text-navy">{report.context?.app_version || "—"}</dd></div>
                        <div><dt className="text-gray-400">Navigateur / OS</dt><dd className="font-medium text-navy">{[report.context?.browser, report.context?.os].filter(Boolean).join(" · ") || "—"}</dd></div>
                        <div><dt className="text-gray-400">Dernière erreur</dt><dd className="font-medium text-navy break-all">{report.context?.last_error_id || "Aucune"}</dd></div>
                      </dl>
                    </div>

                    {!report.duplicate_of_id && (
                      <div className="card p-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="text-xs font-medium text-navy/70">
                          Statut
                          <select aria-label="Statut" className="input-field mt-1" value={report.status} disabled={busy} onChange={(e) => patch({ status: e.target.value })}>
                            {Object.entries(STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                          </select>
                        </label>
                        <label className="text-xs font-medium text-navy/70">
                          Priorité
                          <select aria-label="Priorité" className="input-field mt-1" value={report.priority} disabled={busy} onChange={(e) => patch({ priority: e.target.value })}>
                            {PRIORITY_OPTIONS.map((item) => <option key={item.value} value={item.value} disabled={report.category === "security" && !["high", "urgent"].includes(item.value)}>{item.label}</option>)}
                          </select>
                        </label>
                        <label className="text-xs font-medium text-navy/70">
                          Assigné à
                          <select aria-label="Assigné" className="input-field mt-1" value={report.assignee_id || ""} disabled={busy} onChange={(e) => patch({ assignee_id: e.target.value || null })}>
                            <option value="">Non assigné</option>
                            {assignees.map((dev) => <option key={dev.id} value={dev.id}>{dev.pseudo || dev.ref}</option>)}
                          </select>
                        </label>
                        <form onSubmit={(e) => { e.preventDefault(); patch({ github_issue_url: github.trim() || null }); }} className="text-xs font-medium text-navy/70">
                          Issue GitHub
                          <div className="flex gap-2 mt-1">
                            <input className="input-field min-w-0" value={github} onChange={(e) => setGithub(e.target.value)} placeholder="https://github.com/org/repo/issues/123" />
                            <button type="submit" disabled={busy} className="btn-primary px-3 whitespace-nowrap">Lier</button>
                          </div>
                        </form>
                        <div className="sm:col-span-2 flex flex-wrap gap-2">
                          {report.github_issue_url && (
                            <a href={report.github_issue_url} target="_blank" rel="noreferrer" className="text-xs text-navy underline">Ouvrir l'issue GitHub</a>
                          )}
                          {report.status !== "closed" && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (window.confirm("Clôturer ce signalement pour abus ? Le reporter ne pourra plus répondre.")) {
                                  patch({ status: "closed", closed_reason: "abuse" });
                                }
                              }}
                              className="ml-auto text-xs font-medium text-red-600 hover:underline disabled:opacity-50"
                            >
                              Clôturer pour abus
                            </button>
                          )}
                        </div>
                      </div>
                    )}

                    <div className="card p-5">
                      <h3 className="field-label">Fil public</h3>
                      {detail.messages.length === 0 ? (
                        <p className="text-sm text-gray-400">Aucun message.</p>
                      ) : (
                        <div className="space-y-3">
                          {detail.messages.map((message) => (
                            <div key={message.id} className={`flex ${message.author_side === "staff" ? "justify-end" : "justify-start"}`}>
                              <div className={`max-w-[90%] rounded-2xl px-4 py-2.5 text-sm ${
                                message.author_side === "staff" ? "bg-navy text-white rounded-br-md" : "bg-surface text-navy border border-gray-100 rounded-bl-md"
                              }`}>
                                <p className="text-[10px] opacity-60 mb-1">
                                  {message.author_name} ({message.reporter_pseudo || message.reporter_ref})
                                  {message.report_id !== report.id ? " · fil lié" : ""} · {formatReportDate(message.created_at)}
                                </p>
                                <p className="whitespace-pre-wrap break-words">{message.body}</p>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <form onSubmit={submitReply} className="mt-4">
                        <textarea
                          className="input-field min-h-20 resize-y"
                          maxLength={LIMITS.reportMessage}
                          value={reply}
                          onChange={(e) => setReply(e.target.value)}
                          placeholder="Répondre au reporter…"
                        />
                        <div className="flex items-center justify-between gap-2 mt-2">
                          {report.duplicates_count > 0 ? (
                            <label className="flex items-center gap-2 text-xs text-gray-500">
                              <input type="checkbox" checked={includeLinked} onChange={(e) => setIncludeLinked(e.target.checked)} />
                              Envoyer aussi aux doublons
                            </label>
                          ) : <span />}
                          <button type="submit" disabled={busy || !reply.trim()} className="btn-primary inline-flex items-center gap-2 disabled:opacity-50">
                            <FontAwesomeIcon icon={busy ? faSpinner : faPaperPlane} className={busy ? "animate-spin" : ""} /> Répondre
                          </button>
                        </div>
                      </form>
                    </div>

                    <div className="card p-5 border-amber-200/70">
                      <h3 className="field-label flex items-center gap-2"><FontAwesomeIcon icon={faLock} /> Notes internes</h3>
                      <p className="text-xs text-gray-400 mb-3">Jamais visibles du reporter.</p>
                      {detail.notes.length > 0 && (
                        <div className="space-y-2 mb-3">
                          {detail.notes.map((item) => (
                            <div key={item.id} className="rounded-xl bg-amber-50 border border-amber-200/60 px-3 py-2 text-sm text-navy">
                              <p className="whitespace-pre-wrap break-words">{item.body}</p>
                              <p className="text-[10px] text-amber-800/60 mt-1">{item.author_name} · {formatReportDate(item.created_at)}</p>
                            </div>
                          ))}
                        </div>
                      )}
                      <form onSubmit={submitNote} className="flex items-end gap-2">
                        <textarea className="input-field flex-1 min-h-16 resize-y" maxLength={LIMITS.reportNote} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ajouter une note interne…" />
                        <button type="submit" disabled={busy || !note.trim()} className="btn-primary px-4 h-10 disabled:opacity-50">Ajouter</button>
                      </form>
                    </div>

                    {!report.duplicate_of_id && mergeCandidates.length > 0 && (
                      <div className="card p-5">
                        <h3 className="field-label">Regrouper des doublons</h3>
                        <p className="text-xs text-gray-400 mb-3">Ce signalement sera rattaché au signalement principal sélectionné.</p>
                        <form onSubmit={submitMerge} className="flex flex-col sm:flex-row gap-2">
                          <select className="input-field flex-1" value={canonicalId} onChange={(e) => setCanonicalId(e.target.value)}>
                            <option value="">Choisir le signalement principal…</option>
                            {mergeCandidates.map((item) => (
                              <option key={item.id} value={item.id}>{item.reporter_ref} · {item.excerpt.slice(0, 70)}</option>
                            ))}
                          </select>
                          <button type="submit" disabled={busy || !canonicalId} className="btn-primary whitespace-nowrap disabled:opacity-50">Regrouper</button>
                        </form>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="card p-10 text-center text-sm text-gray-400">Signalement introuvable.</div>
                )}
              </section>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
