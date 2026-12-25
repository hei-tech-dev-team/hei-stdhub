import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/axios";
import Navbar from "../components/layout/Navbar";
import Sidebar from "../components/layout/Sidebar";
import DevNav from "../components/dev/DevNav";
import { parseFileContent } from "../components/chat/chat-utils";
import { safeUrl } from "../utils/safeUrl";
import { LIMITS } from "../../../shared/limits";

const KINDS = [
  { value: "post", label: "Publications" },
  { value: "message", label: "Chat global" },
];

function Item({ item, onRemove }) {
  const file = parseFileContent(item.content);
  const files = file ? [file] : item.attachments || [];
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const remove = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await onRemove(item.id, reason);
    } catch (err) {
      setError(err.response?.data?.error || "Retrait impossible.");
      setBusy(false);
    }
  };

  return (
    <li className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-xs text-gray-500">
        <span>
          {item.author_id ? (
            <Link to={`/dev/users/${item.author_id}`} className="font-medium text-navy underline underline-offset-2">
              {item.author_pseudo} ({item.author_ref})
            </Link>
          ) : (
            <span className="font-medium text-navy">{item.as_bde ? "BDE" : "Compte effacé"}</span>
          )}
        </span>
        <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}</time>
      </div>
      {item.title && <h2 className="mt-2 text-sm font-semibold text-navy break-words">{item.title}</h2>}
      {!file && <p className="mt-2 text-sm text-gray-700 whitespace-pre-wrap [overflow-wrap:anywhere]">{item.content}</p>}
      {files.map(({ url, filename }) => (
        <a key={url} href={safeUrl(url)} target="_blank" rel="noopener noreferrer" className="mt-2 block text-sm text-navy underline underline-offset-2 [overflow-wrap:anywhere]">
          Ouvrir {filename || "le fichier joint"}
        </a>
      ))}
      {asking ? (
        <form onSubmit={remove} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="flex-1 min-w-[12rem] text-xs text-gray-500">
            Motif du retrait
            <input autoFocus required value={reason} onChange={(e) => setReason(e.target.value)} maxLength={LIMITS.moderationReason} className="input-field mt-1" />
          </label>
          <button type="submit" disabled={busy || !reason.trim()} className="px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-medium transition-colors disabled:opacity-50">
            Confirmer le retrait
          </button>
          <button type="button" onClick={() => setAsking(false)} disabled={busy} className="px-4 py-2.5 rounded-xl text-navy text-sm font-medium hover:bg-navy/5 transition-colors">
            Annuler
          </button>
        </form>
      ) : (
        <button type="button" onClick={() => setAsking(true)} className="mt-2 -ml-3 px-3 py-2 rounded-xl text-red-600 text-sm font-medium hover:bg-red-50 transition-colors">
          Retirer
        </button>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-red-700">{error}</p>}
    </li>
  );
}

export default function DevModerationPage() {
  const [kind, setKind] = useState("post");
  const [items, setItems] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError("");
    setItems([]);
    setHasMore(false);
    api.get(`/dev/moderation/${kind}`)
      .then(({ data }) => {
        if (!active) return;
        setItems(data.items);
        setHasMore(data.has_more);
      })
      .catch((err) => active && setError(err.response?.data?.error || "Impossible de charger les contenus."))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [kind]);

  const loadMore = async () => {
    setLoading(true);
    setError("");
    try {
      const { data } = await api.get(`/dev/moderation/${kind}`, { params: { before: items.at(-1).id } });
      setItems((prev) => [...prev, ...data.items]);
      setHasMore(data.has_more);
    } catch (err) {
      setError(err.response?.data?.error || "Impossible de charger la suite.");
    } finally {
      setLoading(false);
    }
  };

  const remove = async (id, reason) => {
    await api.post(`/dev/moderation/${kind}/${id}/remove`, { reason });
    setItems((prev) => prev.filter((item) => item.id !== id));
  };

  return (
    <div className="flex h-app bg-surface overflow-hidden">
      <Sidebar />
      <main className="flex-1 min-w-0 flex flex-col min-h-0 safe-x safe-bottom">
        <Navbar title="Console dev" />
        <div className="flex-1 overflow-y-auto overflow-x-hidden pb-16 lg:pb-0">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
            <DevNav />
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 mb-4">
              <h1 className="text-xl font-bold text-navy">Modération</h1>
              <Link to="/dev/audit?action=moderation" className="text-sm text-navy underline underline-offset-2">Historique des retraits</Link>
              <p className="basis-full text-sm text-gray-500">Chaque retrait est définitif et inscrit au journal avec son motif. Les messages privés ne sont pas accessibles.</p>
            </div>
            <div role="group" aria-label="Type de contenu" className="flex gap-2 mb-4">
              {KINDS.map(({ value, label }) => (
                <button key={value} type="button" aria-pressed={kind === value} disabled={loading} onClick={() => setKind(value)}
                  className={`px-4 py-2 rounded-xl text-sm font-medium transition-colors ${kind === value ? "bg-navy text-white" : "bg-white text-navy hover:bg-navy/5"}`}>
                  {label}
                </button>
              ))}
            </div>
            {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
            <ul className="space-y-3 max-w-3xl">
              {items.map((item) => <Item key={item.id} item={item} onRemove={remove} />)}
            </ul>
            {!loading && !error && !items.length && <p className="py-10 text-center text-sm text-gray-500">Aucun contenu.</p>}
            {loading && !items.length && <p role="status" className="py-10 text-center text-sm text-gray-500">Chargement…</p>}
            {hasMore && (
              <button type="button" onClick={loadMore} disabled={loading} className="mt-4 w-full max-w-3xl py-2.5 rounded-xl bg-white text-navy text-sm font-medium hover:bg-navy/5 transition-colors disabled:opacity-50">
                {loading ? "Chargement…" : "Afficher la suite"}
              </button>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
