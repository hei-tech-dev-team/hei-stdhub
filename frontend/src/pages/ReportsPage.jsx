import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faFlag, faSpinner } from "@fortawesome/free-solid-svg-icons";
import api from "../api/axios";
import { getSocket } from "../socket";
import Navbar from "../components/layout/Navbar";
import Sidebar from "../components/layout/Sidebar";
import {
  CATEGORY_LABELS,
  STATUS_BADGES,
  STATUS_LABELS,
  formatReportDate,
} from "../utils/reportUi";

export default function ReportsPage() {
  const [reports, setReports] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const { data } = await api.get("/reports");
      setReports(data.reports || []);
      setError("");
    } catch (err) {
      setError(err.response?.data?.error || "Impossible de charger vos signalements.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    let active = true;
    let socket;
    const handleUpdate = () => load();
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
  }, [load]);

  return (
    <div className="flex h-app bg-surface overflow-hidden">
      <Sidebar />
      <main className="flex-1 flex flex-col min-h-0 safe-x safe-bottom">
        <Navbar title="Mes signalements" />
        <div className="flex-1 overflow-y-auto overflow-x-hidden pb-16 lg:pb-0">
          <div className="max-w-3xl mx-auto px-4 sm:px-6 py-6 sm:py-8">
            <div className="flex items-center justify-between gap-3 mb-5">
              <div>
                <h1 className="text-xl font-bold text-navy">Mes signalements</h1>
                <p className="text-sm text-gray-400">Suivez leur traitement et échangez avec l'équipe dev.</p>
              </div>
              <Link to="/reports/new" state={{ from: "/reports" }} className="btn-primary inline-flex items-center gap-2 whitespace-nowrap">
                <FontAwesomeIcon icon={faFlag} /> Signaler
              </Link>
            </div>

            {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 mb-4">{error}</div>}

            {loading ? (
              <div className="flex justify-center py-16 text-navy/40"><FontAwesomeIcon icon={faSpinner} className="animate-spin text-xl" /></div>
            ) : reports.length === 0 ? (
              <div className="card p-8 text-center">
                <div className="w-12 h-12 rounded-2xl bg-surface text-navy/40 flex items-center justify-center mx-auto mb-3">
                  <FontAwesomeIcon icon={faFlag} />
                </div>
                <p className="font-semibold text-navy">Aucun signalement pour l'instant</p>
                <p className="text-sm text-gray-400 mt-1">Un problème sur la plateforme ? Signalez-le en quelques secondes.</p>
              </div>
            ) : (
              <div className="space-y-3">
                {reports.map((report) => (
                  <Link
                    key={report.id}
                    to={`/reports/${report.id}`}
                    className="card p-4 flex items-start gap-4 hover:border-gold/50 transition"
                  >
                    <div className="w-10 h-10 rounded-xl bg-surface text-navy flex items-center justify-center shrink-0">
                      <FontAwesomeIcon icon={faFlag} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap mb-1">
                        <span className="text-xs font-medium text-navy">{CATEGORY_LABELS[report.category] || report.category}</span>
                        <span className={`text-[10px] font-medium px-2 py-0.5 rounded-full border ${STATUS_BADGES[report.status] || ""}`}>
                          {STATUS_LABELS[report.status] || report.status}
                        </span>
                        {report.duplicate_of_id && (
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">Regroupé</span>
                        )}
                      </div>
                      {report.title && <p className="text-sm font-semibold text-navy truncate">{report.title}</p>}
                      <p className="text-sm text-gray-500 line-clamp-2">{report.excerpt}</p>
                      <p className="text-[11px] text-gray-400 mt-2">Mis à jour le {formatReportDate(report.updated_at)}</p>
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
