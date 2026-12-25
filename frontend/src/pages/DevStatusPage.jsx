import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/axios";
import Navbar from "../components/layout/Navbar";
import Sidebar from "../components/layout/Sidebar";
import DevNav from "../components/dev/DevNav";
import { APP_VERSION } from "../utils/reportContext";

const MISSING = { off: "Non configuré", error: "Ne répond pas" };

const duration = (seconds) => {
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} jours`;
};

function Panel({ title, children }) {
  return (
    <section className="card p-5 min-w-0">
      <h2 className="text-sm font-semibold text-navy mb-2">{title}</h2>
      <dl className="divide-y divide-gray-100">{children}</dl>
    </section>
  );
}

function Row({ label, children, alert }) {
  return (
    <div className="py-2.5 flex items-baseline justify-between gap-4 text-sm">
      <dt className="text-gray-500">{label}</dt>
      <dd className={`text-right font-medium tabular-nums ${alert ? "text-red-600" : "text-navy"}`}>{children}</dd>
    </div>
  );
}

/** Share of a quota, or why it is unknown. */
function Quota({ label, source, value }) {
  if (source.state !== "ok") return <Row label={label} alert={source.state === "error"}>{MISSING[source.state]}</Row>;
  const high = value >= 80;
  return (
    <div className="py-2.5 text-sm">
      <div className="flex items-baseline justify-between gap-4">
        <dt className="text-gray-500">{label}</dt>
        <dd className={`font-medium tabular-nums ${high ? "text-red-600" : "text-navy"}`}>{value} %{high && " (bientôt plein)"}</dd>
      </div>
      <div aria-hidden="true" className="mt-1.5 h-1.5 rounded-full bg-surface overflow-hidden">
        <div className={`h-full rounded-full ${high ? "bg-red-500" : "bg-navy"}`} style={{ width: `${Math.min(value, 100)}%` }} />
      </div>
    </div>
  );
}

export default function DevStatusPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setData((await api.get("/dev/status")).data);
    } catch (err) {
      setError(err.response?.data?.error || "L'API ne répond pas.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const activity = (value) => (data.activity.state === "ok" ? value(data.activity) : MISSING[data.activity.state]);

  return (
    <div className="flex h-app bg-surface overflow-hidden">
      <Sidebar />
      <main className="flex-1 min-w-0 flex flex-col min-h-0 safe-x safe-bottom">
        <Navbar title="Console dev" />
        <div className="flex-1 overflow-y-auto overflow-x-hidden pb-16 lg:pb-0">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
            <DevNav />
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <h1 className="text-xl font-bold text-navy">État de la plateforme</h1>
              <button type="button" onClick={load} disabled={loading} className="px-4 py-2.5 rounded-xl border border-gray-200 bg-white text-navy text-sm font-medium hover:bg-navy/5 transition-colors disabled:opacity-50">
                {loading ? "Chargement…" : "Actualiser"}
              </button>
            </div>

            {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

            {data && (
              <div className="grid md:grid-cols-2 gap-4" aria-busy={loading}>
                <Panel title="Services">
                  <Row label="Base de données" alert={data.database.state !== "ok"}>{data.database.state === "ok" ? `Répond en ${data.database.ms} ms` : MISSING[data.database.state]}</Row>
                  <Row label="Taille de la base">{activity((a) => `${(a.database_bytes / 1e6).toFixed(1).replace(".", ",")} Mo`)}</Row>
                  <Row label="API démarrée depuis">{duration(data.api.uptime_seconds)}</Row>
                  <Row label="Mémoire de l'API">{data.api.memory_mb} Mo</Row>
                </Panel>
                <Panel title="Membres">
                  <Row label="Inscrits">{activity((a) => a.members)}</Row>
                  <Row label="Actifs sur 24 heures">{activity((a) => a.active_day)}</Row>
                  <Row label="Actifs sur 7 jours">{activity((a) => a.active_week)}</Row>
                  <Row label="Signalements ouverts"><Link to="/dev/reports" className="underline underline-offset-2">{activity((a) => a.open_reports)}</Link></Row>
                </Panel>
                <Panel title="Quotas du mois">
                  <Quota label="Neon, calcul" source={data.neon} value={data.neon.compute} />
                  <Quota label="Neon, transfert" source={data.neon} value={data.neon.transfer} />
                  <Quota label="Cloudinary" source={data.cloudinary} value={data.cloudinary.credits} />
                </Panel>
                <Panel title="Versions en ligne">
                  <Row label="Site">{APP_VERSION}</Row>
                  <Row label="API">{data.api.version}{data.api.commit && ` (${data.api.commit})`}</Row>
                </Panel>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
