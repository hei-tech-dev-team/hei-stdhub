import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import api from "../../api/axios";
import ConfirmModal from "../ui/ConfirmModal";
import { parseFileContent } from "../chat/chat-utils";
import { safeUrl } from "../../utils/safeUrl";

const KINDS = { post: "Publication", message: "Message", user: "Membre" };

const CONFIRM = {
  remove: {
    title: "Retirer ce contenu ?",
    message: "Il disparaît pour tout le monde. Ce retrait est définitif.",
    confirmLabel: "Retirer",
  },
  suspend: {
    title: "Suspendre ce compte ?",
    message: "Le membre est déconnecté et ne peut plus se connecter. Le contenu signalé reste en ligne : retirez-le d'abord si besoin.",
    confirmLabel: "Suspendre",
  },
};

function Report({ item, busy, onAct }) {
  const file = parseFileContent(item.content);
  const files = file ? [file] : item.attachments;
  const button = "px-4 py-2.5 rounded-xl text-sm font-medium transition-colors disabled:opacity-50";

  return (
    <li className="card p-4 sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 text-sm">
        <p className="text-gray-600">
          {KINDS[item.kind]}{item.kind === "user" ? " " : " de "}
          {item.author_ref ? (
            <Link to={`/user/${item.author_ref}`} className="font-medium text-navy underline underline-offset-2">{item.author_pseudo} ({item.author_ref})</Link>
          ) : (
            <span className="font-medium text-navy">{item.kind === "post" ? "BDE ou compte effacé" : "Compte effacé"}</span>
          )}
          {item.author_suspended_at && <span className="ml-2 text-red-700">déjà suspendu</span>}
        </p>
        <time dateTime={item.first_reported_at} className="text-xs text-gray-500 tabular-nums">
          {new Date(item.first_reported_at).toLocaleString("fr-FR", { dateStyle: "short", timeStyle: "short" })}
        </time>
      </div>

      {item.content && !file && (
        <blockquote className="mt-3 rounded-xl bg-surface px-4 py-3 text-sm text-navy whitespace-pre-wrap [overflow-wrap:anywhere]">{item.content}</blockquote>
      )}
      {files.map(({ url, filename }) => (
        <a key={url} href={safeUrl(url)} target="_blank" rel="noopener noreferrer" className="mt-2 block text-sm text-navy underline underline-offset-2 [overflow-wrap:anywhere]">
          Ouvrir {filename || "le fichier joint"}
        </a>
      ))}
      {item.kind !== "user" && !item.removable && <p className="mt-2 text-xs text-gray-500">Ce contenu n'est plus en ligne.</p>}

      <ul aria-label="Motifs" className="mt-3 space-y-1 text-sm text-gray-700">
        {item.reports.map((r) => (
          <li key={r.ref} className="[overflow-wrap:anywhere]"><span className="font-medium text-navy">{r.ref}</span> : {r.reason}</li>
        ))}
      </ul>

      <div className="mt-4 flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => onAct(item, "dismiss")} className={`${button} bg-surface text-navy hover:bg-navy/5`}>Classer sans suite</button>
        {item.removable && (
          <button type="button" disabled={busy} onClick={() => onAct(item, "remove")} className={`${button} text-red-700 hover:bg-red-50`}>Retirer le contenu</button>
        )}
        {item.author_id && !item.author_suspended_at && (
          <button type="button" disabled={busy} onClick={() => onAct(item, "suspend")} className={`${button} text-red-700 hover:bg-red-50`}>Suspendre le compte</button>
        )}
      </div>
    </li>
  );
}

export default function ReportQueue() {
  const [data, setData] = useState(null);
  const [pending, setPending] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      setData((await api.get("/moderation/reports")).data);
    } catch (err) {
      setError(err.response?.data?.error || "Impossible de charger les signalements.");
    }
  }, []);
  useEffect(() => { load(); }, [load]);

  const act = async (item, action) => {
    setPending(null);
    setBusy(true);
    setError("");
    try {
      await api.post(`/moderation/reports/${item.kind}/${item.target_id}/resolve`, { action });
    } catch (err) {
      setError(err.response?.data?.error || "Action impossible.");
    }
    // Suspending changes the other reports of this member; another admin may have acted too.
    await load();
    setBusy(false);
  };

  return (
    <section aria-label="Signalements">
      <p className="mb-4 text-sm text-gray-600 max-w-prose">Les plus anciens d'abord. Chaque décision ferme tous les signalements du contenu et est inscrite au journal.</p>
      {error && <p role="alert" className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error}</p>}
      {!data && !error && <p role="status" className="py-10 text-center text-sm text-gray-500">Chargement…</p>}
      {data && !data.items.length && <p className="py-10 text-center text-sm text-gray-500">Aucun signalement à traiter.</p>}
      <ul className="space-y-3 max-w-3xl">
        {data?.items.map((item) => (
          <Report key={`${item.kind}-${item.target_id}`} item={item} busy={busy} onAct={(it, action) => (action === "dismiss" ? act(it, action) : setPending({ item: it, action }))} />
        ))}
      </ul>
      {data?.has_more && <p className="mt-4 text-sm text-gray-500">D'autres signalements s'afficheront une fois ceux-ci traités.</p>}
      <ConfirmModal open={!!pending} {...CONFIRM[pending?.action]} confirmColor="red" onConfirm={() => act(pending.item, pending.action)} onCancel={() => setPending(null)} />
    </section>
  );
}
