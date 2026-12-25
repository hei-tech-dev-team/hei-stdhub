import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import api from "../api/axios";
import Navbar from "../components/layout/Navbar";
import Sidebar from "../components/layout/Sidebar";
import DevNav from "../components/dev/DevNav";
import { ACTION_GROUPS, ACTION_LABELS, formatDetails } from "../utils/auditUi";

const EMPTY = { action: "", actor: "", target: "", from: "", to: "" };

const formatDate = (value) => new Date(value).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "medium" });

/** Local midnight of a date input, `days` later. */
const midnight = (value, days = 0) => {
  const [year, month, day] = value.split("-").map(Number);
  return new Date(year, month - 1, day + days).toISOString();
};

function Member({ id, reference, pseudo, none }) {
  if (!id) return <span className="text-gray-400">{none}</span>;
  if (!reference) return <span className="text-gray-500 break-all">{id}</span>;
  return (
    <>
      <Link to={`/dev/users/${id}`} className="text-navy font-medium underline underline-offset-2">{reference}</Link>
      <span className="block text-gray-500 break-words">{pseudo}</span>
    </>
  );
}

export default function DevAuditPage() {
  // The security page links here with filters already set.
  const [search] = useSearchParams();
  const initial = Object.fromEntries(Object.keys(EMPTY).map((key) => [key, search.get(key) || ""]));
  const [form, setForm] = useState(initial);
  const [filters, setFilters] = useState(initial);
  const [entries, setEntries] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");

  const params = useMemo(() => {
    const { from, to, ...rest } = filters;
    const query = Object.fromEntries(Object.entries(rest).filter(([, value]) => value.trim()));
    if (from) query.from = midnight(from);
    if (to) query.to = midnight(to, 1);
    return query;
  }, [filters]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    api.get("/dev/audit", { params })
      .then(({ data }) => {
        if (!active) return;
        setEntries(data.entries);
        setHasMore(data.has_more);
      })
      .catch((err) => active && setError(err.response?.data?.error || "Impossible de charger le journal."))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [params]);

  const loadMore = async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get("/dev/audit", { params: { ...params, before: entries.at(-1).id } });
      setEntries((prev) => [...prev, ...data.entries]);
      setHasMore(data.has_more);
    } catch (err) {
      setError(err.response?.data?.error || "Impossible de charger la suite.");
    } finally {
      setLoading(false);
    }
  };

  const exportCsv = async () => {
    setExporting(true);
    setError("");
    try {
      const { data } = await api.get("/dev/audit/export", { params });
      const url = URL.createObjectURL(new Blob([data], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = "stdhub-audit.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err.response?.data?.error || "Export impossible. Réessayez.");
    } finally {
      setExporting(false);
    }
  };

  const field = (name) => ({ value: form[name], onChange: (e) => setForm((prev) => ({ ...prev, [name]: e.target.value })), className: "input-field text-sm mt-1" });

  return (
    <div className="flex h-app bg-surface overflow-hidden">
      <Sidebar />
      <main className="flex-1 min-w-0 flex flex-col min-h-0 safe-x safe-bottom">
        <Navbar title="Console dev" />
        <div className="flex-1 overflow-y-auto overflow-x-hidden pb-16 lg:pb-0">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
            <DevNav />
            <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
              <div>
                <h1 className="text-xl font-bold text-navy">Journal d'audit</h1>
                <p className="text-sm text-gray-500">Qui a fait quoi, et quand. Personne ne peut modifier ces lignes depuis le site.</p>
              </div>
              <button
                type="button"
                onClick={exportCsv}
                disabled={exporting}
                className="px-4 py-2.5 rounded-xl border border-gray-200 bg-white text-navy text-sm font-medium hover:bg-navy/5 transition-colors disabled:opacity-50"
              >
                {exporting ? "Export en cours…" : "Exporter en CSV"}
              </button>
            </div>

            <form
              onSubmit={(e) => { e.preventDefault(); setFilters({ ...form }); }}
              className="card p-4 mb-4 grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs text-gray-500"
            >
              <label className="col-span-2 lg:col-span-1">
                Action
                <select {...field("action")}>
                  <option value="">Toutes</option>
                  {form.action && !ACTION_GROUPS.some(({ value }) => value === form.action) && <option value={form.action}>{ACTION_LABELS[form.action] || form.action}</option>}
                  {ACTION_GROUPS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label>Faite par<input {...field("actor")} placeholder="ADMIN001" maxLength={40} /></label>
              <label>Concerne<input {...field("target")} placeholder="STD25001" maxLength={40} /></label>
              <label>Du<input type="date" {...field("from")} /></label>
              <label>Au<input type="date" {...field("to")} /></label>
              <div className="col-span-full flex gap-2">
                <button type="submit" className="px-4 py-2 rounded-xl bg-navy text-white text-sm font-medium hover:bg-navy-dark transition-colors">Filtrer</button>
                <button type="button" onClick={() => { setForm(EMPTY); setFilters(EMPTY); }} className="px-4 py-2 rounded-xl text-navy text-sm font-medium hover:bg-surface transition-colors">Effacer</button>
              </div>
            </form>

            {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

            <div className="card overflow-hidden" aria-busy={loading}>
              <table className="w-full text-left text-xs">
                <thead className="hidden lg:table-header-group text-gray-500 border-b border-gray-100">
                  <tr>{["Date", "Action", "Faite par", "Concerne", "Détails", "Adresse IP"].map((title) => <th key={title} scope="col" className="px-4 py-3 font-medium">{title}</th>)}</tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {entries.map((entry) => (
                    <tr key={entry.id} className="block lg:table-row px-4 py-3 lg:p-0 align-top [&>td]:block lg:[&>td]:table-cell lg:[&>td]:px-4 lg:[&>td]:py-3">
                      <td className="text-gray-500 whitespace-nowrap tabular-nums">{formatDate(entry.created_at)}</td>
                      <td className="text-navy font-medium">{ACTION_LABELS[entry.action] || entry.action}</td>
                      <td><span className="lg:hidden text-gray-500">Par : </span><Member id={entry.actor_id} reference={entry.actor_ref} pseudo={entry.actor_pseudo} none="Non connecté ou serveur" /></td>
                      <td className={entry.target_id ? "" : "!hidden lg:!table-cell"}><span className="lg:hidden text-gray-500">Concerne : </span><Member id={entry.target_id} reference={entry.target_ref} pseudo={entry.target_pseudo} none="—" /></td>
                      <td className="text-gray-600 lg:max-w-xs break-words [overflow-wrap:anywhere]">{formatDetails(entry.details)}</td>
                      <td className="text-gray-500 break-all">{entry.ip}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!loading && !error && !entries.length && <p className="py-10 text-center text-sm text-gray-500">Aucune ligne pour ces filtres.</p>}
              {loading && !entries.length && <p role="status" className="py-10 text-center text-sm text-gray-500">Chargement…</p>}
            </div>
            {hasMore && (
              <button type="button" onClick={loadMore} disabled={loading} className="mt-4 w-full py-2.5 rounded-xl bg-white text-navy text-sm font-medium hover:bg-navy/5 transition-colors disabled:opacity-50">
                {loading ? "Chargement…" : "Afficher la suite"}
              </button>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
