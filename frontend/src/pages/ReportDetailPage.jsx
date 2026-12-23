import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faArrowLeft,
  faCheck,
  faPaperPlane,
  faSpinner,
  faTriangleExclamation,
} from "@fortawesome/free-solid-svg-icons";
import api from "../api/axios";
import { getSocket } from "../socket";
import Navbar from "../components/layout/Navbar";
import Sidebar from "../components/layout/Sidebar";
import AuthedImage from "../components/reports/AuthedImage";
import { LIMITS } from "../../../shared/limits";
import {
  CATEGORY_LABELS,
  STATUS_BADGES,
  STATUS_LABELS,
  STATUS_STEPS,
  formatReportDate,
} from "../utils/reportUi";

export default function ReportDetailPage() {
  const { id } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await api.get(`/reports/${id}`);
      setData(response.data);
      setError("");
    } catch (err) {
      setError(err.response?.data?.error || "Signalement introuvable.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    let active = true;
    let socket;
    const handleUpdate = (payload) => {
      if (!payload?.reportId || payload.reportId === id) load();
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
  }, [id, load]);

  const handleReply = async (event) => {
    event.preventDefault();
    if (!reply.trim()) return;
    setSending(true);
    setError("");
    try {
      await api.post(`/reports/${id}/messages`, { body: reply.trim() });
      setReply("");
      await load();
    } catch (err) {
      setError(err.response?.data?.error || "Message non envoyé.");
    } finally {
      setSending(false);
    }
  };

  if (loading) {
    return <div className="h-app flex items-center justify-center bg-surface"><FontAwesomeIcon icon={faSpinner} className="animate-spin text-navy/40 text-xl" /></div>;
  }

  if (!data) {
    return (
      <div className="flex h-app bg-surface overflow-hidden">
        <Sidebar />
        <main className="flex-1 flex flex-col min-h-0"><Navbar title="Signalement" /><div className="p-6 text-sm text-red-600">{error}</div></main>
      </div>
    );
  }

  const { report, messages, events, attachments } = data;
  const reached = new Set(["received"]);
  const stepDates = { received: report.created_at };
  for (const item of events) {
    if (item.type === "status_changed" && item.to_status) {
      reached.add(item.to_status);
      stepDates[item.to_status] = item.created_at;
    }
  }
  const mergedEvents = events.filter((item) => item.type === "merged");

  return (
    <div className="flex h-app bg-surface overflow-hidden">
      <Sidebar />
      <main className="flex-1 flex flex-col min-h-0 safe-x safe-bottom">
        <Navbar title="Signalement" />
        <div className="flex-1 overflow-y-auto overflow-x-hidden pb-16 lg:pb-0">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-4">
            <Link to="/reports" className="inline-flex items-center gap-2 text-sm text-navy/60 hover:text-navy">
              <FontAwesomeIcon icon={faArrowLeft} /> Mes signalements
            </Link>

            {error && (
              <div role="alert" className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
                <FontAwesomeIcon icon={faTriangleExclamation} /> {error}
              </div>
            )}

            <div className="card p-5">
              <div className="flex items-start justify-between gap-3 flex-wrap">
                <div>
                  <p className="text-xs font-medium text-navy/60">{CATEGORY_LABELS[report.category] || report.category}</p>
                  <h1 className="text-lg font-bold text-navy mt-0.5">
                    {report.title || "Signalement"}
                  </h1>
                </div>
                <span className={`text-xs font-medium px-2.5 py-1 rounded-full border ${STATUS_BADGES[report.status] || ""}`}>
                  {STATUS_LABELS[report.status] || report.status}
                </span>
              </div>

              <div className="mt-5 grid grid-cols-4 gap-2">
                {STATUS_STEPS.map((step) => {
                  const isCurrent = report.status === step;
                  const done = reached.has(step);
                  return (
                    <div key={step} className="text-center">
                      <div className={`mx-auto w-7 h-7 rounded-full flex items-center justify-center text-[11px] border ${
                        isCurrent
                          ? "bg-navy text-white border-navy"
                          : done
                            ? "bg-green-50 text-green-700 border-green-200"
                            : "bg-white text-gray-300 border-gray-200"
                      }`}>
                        {done && !isCurrent ? <FontAwesomeIcon icon={faCheck} /> : null}
                      </div>
                      <p className={`mt-1.5 text-[10px] font-medium ${isCurrent ? "text-navy" : done ? "text-green-700" : "text-gray-400"}`}>
                        {STATUS_LABELS[step]}
                      </p>
                      {stepDates[step] && <p className="text-[9px] text-gray-400 mt-0.5">{formatReportDate(stepDates[step])}</p>}
                    </div>
                  );
                })}
              </div>

              {report.merged && (
                <div className="mt-4 rounded-xl border border-purple-200 bg-purple-50 px-3 py-2 text-xs text-purple-800">
                  Ce signalement a été regroupé avec un signalement similaire{mergedEvents[0] ? ` le ${formatReportDate(mergedEvents[0].created_at)}` : ""}.
                </div>
              )}
            </div>

            <div className="card p-5">
              <h2 className="field-label">Description</h2>
              <p className="text-sm text-navy whitespace-pre-wrap leading-relaxed">{report.description}</p>
              {attachments.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mt-4">
                  {attachments.map((item) => <AuthedImage key={item.id} id={item.id} className="w-full" />)}
                </div>
              )}
            </div>

            <div className="card p-5">
              <h2 className="field-label">Informations jointes</h2>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-2 text-xs">
                <div><dt className="text-gray-400">Page</dt><dd className="font-medium text-navy break-all">{report.context?.route || "—"}</dd></div>
                <div><dt className="text-gray-400">Version</dt><dd className="font-medium text-navy">{report.context?.app_version || "—"}</dd></div>
                <div><dt className="text-gray-400">Navigateur / OS</dt><dd className="font-medium text-navy">{[report.context?.browser, report.context?.os].filter(Boolean).join(" · ") || "—"}</dd></div>
                <div><dt className="text-gray-400">Date d'envoi</dt><dd className="font-medium text-navy">{formatReportDate(report.created_at)}</dd></div>
                <div className="sm:col-span-2"><dt className="text-gray-400">Dernière erreur</dt><dd className="font-medium text-navy break-all">{report.context?.last_error_id || "Aucune"}</dd></div>
              </dl>
            </div>

            <div className="card p-5">
              <h2 className="field-label">Échanges avec l'équipe dev</h2>
              {messages.length === 0 ? (
                <p className="text-sm text-gray-400">Aucun message pour l'instant.</p>
              ) : (
                <div className="space-y-3">
                  {messages.map((message) => (
                    <div key={message.id} className={`flex ${message.author_side === "reporter" ? "justify-end" : "justify-start"}`}>
                      <div className={`max-w-[85%] rounded-2xl px-4 py-2.5 text-sm ${
                        message.author_side === "reporter"
                          ? "bg-navy text-white rounded-br-md"
                          : "bg-surface text-navy border border-gray-100 rounded-bl-md"
                      }`}>
                        <p className="text-[10px] opacity-60 mb-1">
                          {message.author_side === "reporter" ? "Vous" : message.author_name} · {formatReportDate(message.created_at)}
                        </p>
                        <p className="whitespace-pre-wrap break-words">{message.body}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {report.can_reply ? (
                <form onSubmit={handleReply} className="mt-4 flex items-end gap-2">
                  <textarea
                    className="input-field flex-1 min-h-20 resize-y"
                    maxLength={LIMITS.reportMessage}
                    value={reply}
                    onChange={(event) => setReply(event.target.value)}
                    placeholder="Répondre à l'équipe dev…"
                  />
                  <button type="submit" disabled={sending || !reply.trim()} className="btn-primary px-4 h-11 flex items-center justify-center disabled:opacity-50">
                    <FontAwesomeIcon icon={sending ? faSpinner : faPaperPlane} className={sending ? "animate-spin" : ""} />
                  </button>
                </form>
              ) : (
                <p className="mt-4 rounded-xl bg-gray-50 border border-gray-200 px-3 py-2 text-xs text-gray-500">
                  Ce signalement est clôturé et ne peut plus recevoir de réponse.
                </p>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
