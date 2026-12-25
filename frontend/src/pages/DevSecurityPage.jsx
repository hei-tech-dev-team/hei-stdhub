import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/axios";
import Navbar from "../components/layout/Navbar";
import Sidebar from "../components/layout/Sidebar";
import DevNav from "../components/dev/DevNav";

const PERIODS = [
  { days: 1, label: "24 heures" },
  { days: 7, label: "7 jours" },
  { days: 30, label: "30 jours" },
];

const COUNTS = [
  { action: "auth.login.failed", label: "Connexions échouées" },
  { action: "auth.2fa.failed", label: "Codes 2FA refusés" },
  { action: "auth.login.locked", label: "Comptes bloqués 15 min" },
  { action: "auth.2fa.locked", label: "Codes 2FA bloqués" },
  { action: "auth.login.new_device", label: "Nouveaux appareils" },
  { action: "rate_limit.hit", label: "Limites atteintes" },
];

const formatDate = (value) => new Date(value).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" });

function Ranking({ title, help, headers, rows }) {
  return (
    <section className="card p-5 min-w-0">
      <h2 className="text-sm font-semibold text-navy">{title}</h2>
      <p className="text-xs text-gray-500 mb-3">{help}</p>
      {rows.length ? (
        <table className="w-full text-left text-xs">
          <thead className="text-gray-500">
            <tr>{headers.map((header) => <th key={header} scope="col" className="py-2 pr-3 font-medium">{header}</th>)}</tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {rows.map(({ key, cells }) => (
              <tr key={key}>{cells.map((cell, index) => <td key={headers[index]} className="py-2 pr-3 text-navy tabular-nums [overflow-wrap:anywhere]">{cell}</td>)}</tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p className="py-6 text-center text-sm text-gray-500">Aucun échec sur cette période.</p>
      )}
    </section>
  );
}

export default function DevSecurityPage() {
  const [days, setDays] = useState(7);
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setError("");
    api.get("/dev/audit/security", { params: { days } })
      .then((res) => active && setData(res.data))
      .catch((err) => active && setError(err.response?.data?.error || "Impossible de charger la page."));
    return () => { active = false; };
  }, [days]);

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
                <h1 className="text-xl font-bold text-navy">Sécurité</h1>
                <p className="text-sm text-gray-500">Un chiffre ouvre les lignes du journal, toutes périodes confondues.</p>
              </div>
              <label className="text-xs text-gray-500">
                Période
                <select value={days} onChange={(e) => setDays(Number(e.target.value))} className="input-field text-sm mt-1">
                  {PERIODS.map((period) => <option key={period.days} value={period.days}>{period.label}</option>)}
                </select>
              </label>
            </div>

            {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
            {!data && !error && <p role="status" className="py-10 text-center text-sm text-gray-500">Chargement…</p>}

            {data && (
              <>
                <ul className="card grid grid-cols-2 lg:grid-cols-6 mb-4 p-2">
                  {COUNTS.map(({ action, label }) => (
                    <li key={action}>
                      <Link to={`/dev/audit?action=${action}`} className="block h-full rounded-xl p-3 hover:bg-surface transition-colors">
                        <span className="block text-2xl font-semibold text-navy tabular-nums">{data.counts[action]}</span>
                        <span className="text-xs text-gray-500">{label}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
                <div className="grid lg:grid-cols-2 gap-4">
                  <Ranking
                    title="Comptes les plus visés"
                    help="Mots de passe et codes 2FA refusés."
                    headers={["Compte", "Échecs", "Dernier"]}
                    rows={data.accounts.map((row) => ({
                      key: row.target_id || "unknown",
                      cells: [
                        row.target_id ? <Link to={`/dev/audit?action=auth&target=${row.target_id}`} className="underline underline-offset-2">{row.ref || row.target_id}</Link> : "Identifiants inconnus",
                        row.count,
                        formatDate(row.last_at),
                      ],
                    }))}
                  />
                  <Ranking
                    title="Adresses IP"
                    help="Beaucoup de comptes pour une seule adresse peut être une attaque, ou le Wi-Fi de l'école."
                    headers={["Adresse", "Échecs", "Comptes", "Dernier"]}
                    rows={data.ips.map((row) => ({ key: row.ip, cells: [row.ip, row.count, row.accounts, formatDate(row.last_at)] }))}
                  />
                </div>
              </>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
