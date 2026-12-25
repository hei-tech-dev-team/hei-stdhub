import { useCallback, useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import api from "../api/axios";
import Navbar from "../components/layout/Navbar";
import Sidebar from "../components/layout/Sidebar";
import ConfirmModal from "../components/ui/ConfirmModal";
import UserAvatar from "../components/ui/UserAvatar";
import DevNav from "../components/dev/DevNav";
import { formatSessionDate, sessionDeviceLabel } from "../utils/sessionUi";

const ROLE_LABELS = { student: "Étudiant", teacher: "Professeur", bde: "BDE", admin: "Admin", developer: "Développeur" };

const accountState = (member) => {
  if (member.suspended_at) return "Suspendu";
  if (member.deletion_at) return `Suppression prévue le ${new Date(member.deletion_at).toLocaleDateString("fr-FR")}`;
  if (member.deactivated_at) return "Désactivé";
  return "Actif";
};

export default function DevUsersPage() {
  const { id } = useParams();
  // In the URL: App rebuilds the page on every path change, so state would lose the results.
  const [params, setParams] = useSearchParams();
  const q = params.get("q") || "";
  const [query, setQuery] = useState(q);
  const [results, setResults] = useState(null);
  const [detail, setDetail] = useState(null);
  const [toClose, setToClose] = useState(null); // { path, message }, or null
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      setDetail((await api.get(`/dev/users/${id}`)).data);
    } catch (err) {
      setError(err.response?.data?.error || "Impossible de charger ce membre.");
    }
  }, [id]);

  useEffect(() => {
    setDetail(null);
    if (id) load();
  }, [id, load]);

  useEffect(() => {
    if (!q) return undefined;
    let active = true;
    api.get("/admin/users", { params: { q, limit: 20 } })
      .then(({ data }) => active && setResults(data))
      .catch((err) => active && setError(err.response?.data?.error || "Recherche impossible."));
    return () => { active = false; };
  }, [q]);

  const close = async () => {
    const { path } = toClose;
    setToClose(null);
    setBusy(true);
    setError("");
    try {
      await api.delete(`/dev/users/${id}/sessions${path}`);
      await load();
    } catch (err) {
      setError(err.response?.data?.error || "Déconnexion impossible. Réessayez.");
    } finally {
      setBusy(false);
    }
  };

  const member = detail?.user;

  return (
    <div className="flex h-app bg-surface overflow-hidden">
      <Sidebar />
      <main className="flex-1 min-w-0 flex flex-col min-h-0 safe-x safe-bottom">
        <Navbar title="Console dev" />
        <div className="flex-1 overflow-y-auto overflow-x-hidden pb-16 lg:pb-0">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
            <DevNav />
            <h1 className="text-xl font-bold text-navy">Membres</h1>
            <p className="text-sm text-gray-500 mb-4">Voir où un membre est connecté, et le déconnecter. Chaque consultation est inscrite au journal.</p>

            {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}

            <div className="grid lg:grid-cols-[320px_minmax(0,1fr)] gap-4 items-start">
              <section className="card p-4">
                <form onSubmit={(e) => { e.preventDefault(); setParams({ q: query.trim() }); }} className="flex items-end gap-2">
                  <label className="text-xs text-gray-500 flex-1 min-w-0">
                    Référence, pseudo ou email exact
                    <input required maxLength={100} value={query} onChange={(e) => setQuery(e.target.value)} className="input-field text-sm mt-1" />
                  </label>
                  <button type="submit" disabled={busy} className="px-4 py-2.5 rounded-xl bg-navy text-white text-sm font-medium hover:bg-navy-dark transition-colors disabled:opacity-50">Chercher</button>
                </form>
                {results && (
                  <ul className="mt-3 divide-y divide-gray-100">
                    {results.users.map((row) => (
                      <li key={row.id}>
                        <Link to={`/dev/users/${row.id}?${params}`} aria-current={row.id === id ? "page" : undefined} className={`block rounded-xl px-3 py-2 text-sm hover:bg-surface transition-colors ${row.id === id ? "bg-surface" : ""}`}>
                          <span className="block text-navy font-medium">{row.ref}</span>
                          <span className="block text-xs text-gray-500 break-words">{row.pseudo}</span>
                        </Link>
                      </li>
                    ))}
                    {!results.users.length && <li className="py-6 text-center text-sm text-gray-500">Aucun membre trouvé.</li>}
                    {results.total > results.users.length && <li className="py-2 text-xs text-gray-500">{results.total} résultats : précisez la recherche.</li>}
                  </ul>
                )}
              </section>

              {!id && <p className="card p-10 text-center text-sm text-gray-500">Cherchez un membre, puis choisissez-le.</p>}
              {id && !member && !error && <p role="status" className="card p-10 text-center text-sm text-gray-500">Chargement…</p>}
              {member && (
                <div className="space-y-4 min-w-0">
                  <section className="card p-5 flex flex-wrap items-center gap-4">
                    <UserAvatar name={member.pseudo} avatar={member.avatar} size="14" />
                    <div className="min-w-0 flex-1">
                      <h2 className="text-navy font-semibold break-words">{member.pseudo}</h2>
                      <p className="text-sm text-gray-500 break-words">{member.ref}, {member.prenom} {member.nom}</p>
                      <p className="text-xs text-gray-500">{ROLE_LABELS[member.role]}. {accountState(member)}. 2FA {member.two_factor ? "active" : "inactive"}. Inscrit le {new Date(member.created_at).toLocaleDateString("fr-FR")}.</p>
                    </div>
                    <Link to={`/dev/audit?target=${member.ref}`} className="basis-full sm:basis-auto text-sm text-navy underline underline-offset-2">Voir son historique</Link>
                  </section>

                  <section className="card p-5">
                    <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
                      <h2 className="text-sm font-semibold text-navy">Sessions actives</h2>
                      {detail.sessions.length > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setToClose({ path: "", message: `${member.ref} sera déconnecté de tous ses appareils et devra se reconnecter.` })}
                          className="px-3 py-2 rounded-xl border border-red-200 text-red-600 text-sm font-medium hover:bg-red-50 transition-colors disabled:opacity-50"
                        >
                          Déconnecter partout
                        </button>
                      )}
                    </div>
                    {detail.sessions.length ? (
                      <ul className="divide-y divide-gray-100">
                        {detail.sessions.map((session) => (
                          <li key={session.id} className="py-3 flex items-center gap-3">
                            <div className="min-w-0 flex-1 text-xs text-gray-500">
                              <p className="text-sm text-navy font-medium">{sessionDeviceLabel(session.user_agent)}{session.current && " (votre session)"}</p>
                              <p className="break-all">{session.ip || "IP inconnue"}</p>
                              <p>Connecté le {formatSessionDate(session.created_at)}, actif le {formatSessionDate(session.last_used_at)}</p>
                            </div>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => setToClose({ path: `/${session.id}`, message: `${member.ref} sera déconnecté de cet appareil : ${sessionDeviceLabel(session.user_agent)}.` })}
                              className="px-3 py-2 rounded-xl text-red-600 text-sm font-medium hover:bg-red-50 transition-colors disabled:opacity-50"
                            >
                              Déconnecter
                            </button>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="py-6 text-center text-sm text-gray-500">Aucune session active.</p>
                    )}
                  </section>
                </div>
              )}
            </div>
          </div>
        </div>
      </main>
      <ConfirmModal
        open={!!toClose}
        title="Déconnecter ce membre ?"
        message={toClose?.message}
        confirmLabel="Déconnecter"
        confirmColor="red"
        onConfirm={close}
        onCancel={() => setToClose(null)}
      />
    </div>
  );
}
