import { useState, useEffect, useCallback, useRef } from "react";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import {
  faUsers,
  faComments,
  faSearch,
  faTrash,
  faUserShield,
  faUserGraduate,
  faChalkboardTeacher,
  faSpinner,
  faPlus,
  faCopy,
  faTicket,
  faTimes,
  faCheck,
  faArrowUp,
  faUserPlus,
  faMagic,
  faEnvelope,
  faCheckCircle,
  faExclamationTriangle,
  faAngleLeft,
  faAngleRight,
  faCode,
  faUserSlash,
  faUserCheck,
  faKey
} from "@fortawesome/free-solid-svg-icons";
import api from "../api/axios";
import { useAuth } from "../context/AuthContext";
import { getSocket } from "../socket";
import Sidebar from "../components/layout/Sidebar";
import { expandRoleFilter } from "../utils/roleFilter";
import { TeacherUeModal } from "../components/modal/TeacherUeModal";
import { LIMITS } from "../../../shared/limits";

const ROLE_CONFIG = {
  student: { label: "Étudiant", icon: faUserGraduate, color: "bg-cyan-100 text-cyan-700 border-cyan-200" },
  teacher: { label: "Professeur", icon: faChalkboardTeacher, color: "bg-purple-100 text-purple-700 border-purple-200" },
  admin: { label: "Admin", icon: faUserShield, color: "bg-red-100 text-red-700 border-red-200" },
  bde: { label: "BDE", icon: faUsers, color: "bg-yellow-100 text-yellow-700 border-yellow-200" },
};

const TABS = [
  { key: "users", label: "Utilisateurs", icon: faUsers },
  { key: "invitations", label: "Invitations", icon: faTicket },
];

function StatCard({ icon, label, value, color, _trend }) {
  return (
    <div className="bg-white rounded-2xl border border-gray-100 p-5 flex items-center gap-4">
      <div className={`w-12 h-12 rounded-xl flex items-center justify-center ${color}`}>
        <FontAwesomeIcon icon={icon} className="text-lg" />
      </div>
      <div>
        <p className="text-2xl font-semibold text-navy">{value ?? "—"}</p>
        <p className="text-[11px] font-medium text-navy/50 uppercase tracking-[0.1em]">{label}</p>
      </div>
    </div>
  );
}

function Toast({ message, type, onClose }) {
  useEffect(() => {
    const t = setTimeout(onClose, 4000);
    return () => clearTimeout(t);
  }, [onClose]);

  const colors = {
    success: "bg-green-50 border-green-200 text-green-700",
    error: "bg-red-50 border-red-200 text-red-700",
    info: "bg-blue-50 border-blue-200 text-blue-700",
  };

  const icons = {
    success: faCheckCircle,
    error: faExclamationTriangle,
    info: faEnvelope,
  };

  return (
    <div className={`fixed top-[calc(env(safe-area-inset-top,0px)+1rem)] right-[calc(env(safe-area-inset-right,0px)+1rem)] z-[100] flex items-center gap-3 px-5 py-3 rounded-2xl border shadow-modal animate-slide-up ${colors[type] || colors.info}`}>
      <FontAwesomeIcon icon={icons[type] || icons.info} />
      <p className="text-sm font-medium">{message}</p>
      <button onClick={onClose} className="ml-2 opacity-60 hover:opacity-100 transition">
        <FontAwesomeIcon icon={faTimes} className="text-xs" />
      </button>
    </div>
  );
}

function ConfirmModal({ open, title, message, confirmLabel, confirmColor, icon, onConfirm, onCancel }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 bg-navy/40 z-50 flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-white rounded-2xl border border-gray-100 shadow-modal p-6 w-full max-w-sm animate-slide-up">
        <div className={`w-12 h-12 rounded-2xl flex items-center justify-center mx-auto mb-4 ${confirmColor === "red" ? "bg-red-50" : "bg-navy/10"}`}>
          <FontAwesomeIcon icon={icon || faExclamationTriangle} className={`text-xl ${confirmColor === "red" ? "text-red-500" : "text-navy"}`} />
        </div>
        <h3 className="font-semibold text-navy text-center text-base mb-2">{title}</h3>
        <p className="text-gray-400 text-sm text-center mb-6">{message}</p>
        <div className="flex gap-3">
          <button
            type="button"
            onClick={onCancel}
            className="btn-primary flex-1"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`${confirmColor === "red" ? "btn-danger" : "btn-primary"} flex-1`}
          >
            {confirmLabel || "Confirmer"}
          </button>
        </div>
      </div>
    </div>
  );
}

export default function AdminPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState("users");
  const [stats, setStats] = useState(null);
  const [users, setUsers] = useState([]);
  const [invitations, setInvitations] = useState([]);
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [copiedId, setCopiedId] = useState(null);
  const [showTop, setShowTop] = useState(false);

  const [newStudent, setNewStudent] = useState({
    nom: "", prenom: "", email: "",
  });
  const [generatedRef, setGeneratedRef] = useState("STD2");
  const [emailError, setEmailError] = useState("");

  useEffect(() => {
    if (newStudent.prenom.trim() && newStudent.nom.trim()) {
      const autoEmail = `hei.${newStudent.prenom.trim().toLowerCase()}.${newStudent.nom.trim().toLowerCase()}@gmail.com`;
      setNewStudent((prev) => ({ ...prev, email: autoEmail }));
    }
  }, [newStudent.prenom, newStudent.nom]);

  const [registerLoading, setRegisterLoading] = useState(false);
  const [registerDone, setRegisterDone] = useState(false);

  const [toast, setToast] = useState(null);

  const now = new Date();
  const currentYear = now.getFullYear().toString().slice(-2);

  const mainRef = useRef();

  useEffect(() => {
    const handleScroll = () => {
      setShowTop(mainRef.current?.scrollTop > 300);
    };
    const mainEl = mainRef.current;
    if (mainEl) {
      mainEl.addEventListener("scroll", handleScroll);
      return () => mainEl.removeEventListener("scroll", handleScroll);
    }
  }, []);

  useEffect(() => {
    const fetchStats = () => {
      api.get("/admin/stats").then(({ data }) => setStats(data)).catch(() => {});
    };
    fetchStats();
    const interval = setInterval(fetchStats, 3000);
    return () => clearInterval(interval);
  }, []);

  const [showInvModal, setShowInvModal] = useState(false);
  const [invRole, setInvRole] = useState("student");
  const [invMaxUses, setInvMaxUses] = useState(1);
  const [invLoading, setInvLoading] = useState(false);
  const [invError, setInvError] = useState("");

  const [showBulkModal, setShowBulkModal] = useState(false);
  const [bulkRole, setBulkRole] = useState("student");
  const [bulkCount, setBulkCount] = useState(10);
  const [bulkMaxUses, setBulkMaxUses] = useState(1);
  const [bulkLoading, setBulkLoading] = useState(false);
  const [bulkError, setBulkError] = useState("");
  const [bulkCodes, setBulkCodes] = useState([]);
  const [allCopied, setAllCopied] = useState(false);

  const [userPage, setUserPage] = useState(0);
  const [userTotal, setUserTotal] = useState(0);
  const [invPage, setInvPage] = useState(0);
  const [invTotal, setInvTotal] = useState(0);
  const PAGE_SIZE = 50;

  const [confirmState, setConfirmState] = useState(null);

  const [customUes, setCustomUes] = useState([]);
  const [selectedTeacherForUes, setSelectedTeacherForUes] = useState(null);

  const [newUeCode, setNewUeCode] = useState("");
  const [createUeLoading, setCreateUeLoading] = useState(false);

  const loadCustomUes = useCallback(() => {
    api.get("/custom-ues")
      .then(({ data }) => setCustomUes(data))
      .catch(console.error);
  }, []);

  useEffect(() => {
    loadCustomUes();
  }, [loadCustomUes]);

  const handleCreateCustomUe = async (e) => {
    e.preventDefault();
    if (!newUeCode.trim()) return;
    setCreateUeLoading(true);
    try {
      await api.post("/custom-ues", { ue: newUeCode.trim() });
      setNewUeCode("");
      loadCustomUes();
      showToast("UE créée avec succès !");
    } catch (err) {
      showToast(err.response?.data?.error || "Erreur création UE", "error");
    } finally {
      setCreateUeLoading(false);
    }
  };

  const handleDeleteCustomUe = async (id) => {
    try {
      const { data } = await api.delete(`/custom-ues/${id}`);
      
      loadCustomUes();

      if (data.deletedUe) {
        setUsers((prevUsers) =>
          prevUsers.map((u) => ({
            ...u,
            ues: Array.isArray(u.ues) ? u.ues.filter((ue) => ue !== data.deletedUe) : [],
          }))
        );
      }

      showToast("UE supprimée avec succès.");
    } catch (_err) {
      showToast("Erreur lors de la suppression", "error");
    }
  };

  const handleSaveTeacherUes = async (teacherId, uesArray) => {
    try {
      const { data } = await api.patch(`/admin/users/${teacherId}/ues`, { ues: uesArray });
      setUsers((prev) =>
        prev.map((u) => (u.id === teacherId ? { ...u, ues: data.ues } : u))
      );
      setSelectedTeacherForUes(null);
      showToast("UEs mises à jour !");
    } catch (err) {
      showToast(err.response?.data?.error || "Erreur de mise à jour des UEs", "error");
    }
  };

  const showToast = (message, type = "success") => {
    setToast({ message, type, id: Date.now() });
  };

  useEffect(() => { setUserPage(0); }, [search, roleFilter]);

  const loadUsers = useCallback(() => {
    setLoading(true);
    const params = { limit: PAGE_SIZE, offset: userPage * PAGE_SIZE };
    if (search) params.q = search;
    if (roleFilter) params.role = expandRoleFilter(roleFilter);
    api.get("/admin/users", { params })
      .then(({ data }) => {
        setUsers(Array.isArray(data.users) ? data.users : Array.isArray(data) ? data : []);
        setUserTotal(data.total || 0);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [search, roleFilter, userPage]);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  useEffect(() => {
    getSocket().then((socket) => {
      socket.on("user:registered", (newUser) => {
        const { first_login: _firstLogin, ...safeUser } = newUser;
        setUsers((prev) => [safeUser, ...prev]);
      });
    }).catch(console.error);
  }, []);

  const loadInvitations = useCallback(() => {
    api.get("/admin/invitations", { params: { limit: PAGE_SIZE, offset: invPage * PAGE_SIZE } })
      .then(({ data }) => {
        setInvitations(Array.isArray(data.invitations) ? data.invitations : Array.isArray(data) ? data : []);
        setInvTotal(data.total || 0);
      })
      .catch(console.error);
  }, [invPage]);

  useEffect(() => {
    if (tab === "invitations") loadInvitations();
  }, [tab, loadInvitations]);

  const handleRoleChange = async (userId, newRole) => {
    try {
      const { data } = await api.patch(`/admin/users/${userId}/role`, { role: newRole });
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, role: data.role } : u)));
      showToast(`Rôle modifié → ${ROLE_CONFIG[data.role]?.label}`);
    } catch (err) {
      showToast(err.response?.data?.error || "Erreur lors du changement de rôle", "error");
    }
  };

  const [editingEmailId, setEditingEmailId] = useState(null);
  const [editEmailValue, setEditEmailValue] = useState("");

  const handleEmailSave = async (userId) => {
    try {
      const { data } = await api.patch(`/admin/users/${userId}/email`, { email: editEmailValue });
      setUsers((prev) => prev.map((u) => (u.id === userId ? { ...u, email: data.email } : u)));
      setEditingEmailId(null);
      showToast("Email modifié avec succès");
    } catch (err) {
      showToast(err.response?.data?.error || "Erreur lors de la modification", "error");
    }
  };

  const handleSuspension = async (u) => {
    try {
      const { data } = await api.patch(`/admin/users/${u.id}/suspension`, { suspended: !u.suspended_at });
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, suspended_at: data.suspended_at } : x)));
      showToast(data.suspended_at ? `${u.ref} suspendu` : `${u.ref} réactivé`);
    } catch (err) {
      showToast(err.response?.data?.error || "Erreur lors de la suspension", "error");
    }
  };

  const renderSuspensionButton = (u, className) => {
    const label = u.suspended_at ? "Réactiver" : "Suspendre";
    return (
      <button
        type="button"
        onClick={() => setConfirmState({
          title: `${label} ce compte ?`,
          message: u.suspended_at
            ? `${u.ref} — ${u.prenom} ${u.nom} pourra de nouveau se connecter.`
            : `${u.ref} — ${u.prenom} ${u.nom} sera déconnecté et ne pourra plus se connecter. Rien n'est supprimé.`,
          confirmLabel: label,
          confirmColor: u.suspended_at ? undefined : "red",
          icon: u.suspended_at ? faUserCheck : faUserSlash,
          onConfirm: () => { handleSuspension(u); setConfirmState(null); },
          onCancel: () => setConfirmState(null),
        })}
        className={className}
        title={label}
        aria-label={`${label} ${u.ref}`}
      >
        <FontAwesomeIcon icon={u.suspended_at ? faUserCheck : faUserSlash} />
      </button>
    );
  };

  const handleTwoFactorReset = async (u) => {
    try {
      await api.delete(`/admin/users/${u.id}/two-factor`);
      setUsers((prev) => prev.map((x) => (x.id === u.id ? { ...x, two_factor: false } : x)));
      showToast(`Double authentification de ${u.ref} retirée`);
    } catch (err) {
      showToast(err.response?.data?.error || "Erreur lors de la réinitialisation", "error");
    }
  };

  // Developers only, like the API route.
  const renderTwoFactorButton = (u, className) => user.role === "developer" && u.two_factor && (
    <button
      type="button"
      onClick={() => setConfirmState({
        title: "Retirer sa double authentification ?",
        message: `${u.ref} — ${u.prenom} ${u.nom} sera déconnecté et se connectera avec son seul mot de passe. Vérifiez d'abord que la demande vient bien de cette personne.`,
        confirmLabel: "Retirer",
        confirmColor: "red",
        icon: faKey,
        onConfirm: () => { handleTwoFactorReset(u); setConfirmState(null); },
        onCancel: () => setConfirmState(null),
      })}
      className={className}
      title="Retirer la double authentification"
      aria-label={`Retirer la double authentification de ${u.ref}`}
    >
      <FontAwesomeIcon icon={faKey} />
    </button>
  );

  const suspendedBadge = <span className="ml-2 px-2 py-0.5 rounded-full bg-red-50 text-red-600 text-xs font-medium">Suspendu</span>;

  const handleDelete = async (userId, ref) => {
    try {
      await api.delete(`/admin/users/${userId}`);
      setUsers((prev) => prev.filter((u) => u.id !== userId));
      api.get("/admin/stats").then(({ data }) => setStats(data)).catch(console.error);
      showToast(`${ref} supprimé`);
    } catch (err) {
      showToast(err.response?.data?.error || "Erreur lors de la suppression", "error");
    }
  };

  const handleCreateInvitation = async () => {
    setInvLoading(true);
    setInvError("");
    try {
      const { data } = await api.post("/admin/invitations", { role: invRole, max_uses: invMaxUses });
      setInvitations((prev) => [data, ...prev]);
      setShowInvModal(false);
      setTab("invitations");
      showToast("Code d'invitation généré !");
    } catch (err) {
      setInvError(err.response?.data?.error || "Erreur lors de la création.");
    } finally {
      setInvLoading(false);
    }
  };

  const handleDeleteInvitation = async (id) => {
    try {
      await api.delete(`/admin/invitations/${id}`);
      setInvitations((prev) => prev.filter((i) => i.id !== id));
      showToast("Invitation supprimée");
    } catch (_err) {
      showToast("Erreur lors de la suppression", "error");
    }
  };

  const STUDENT_EMAIL_REGEX = /^hei\.[a-zA-Z0-9._%+-]+(\.\d+)?@gmail\.com$/;

  const handleRegisterStudent = async (e) => {
    e.preventDefault();
    if (!newStudent.nom.trim() || !newStudent.prenom.trim() || !newStudent.email.trim() || !generatedRef.trim()) return;
    if (!STUDENT_EMAIL_REGEX.test(newStudent.email.trim())) {
      setEmailError("L'email doit suivre le format hei.prenom.nom@gmail.com");
      return;
    }
    setRegisterLoading(true);
    try {
      const { data } = await api.post("/auth/register", {
        nom: newStudent.nom.trim(),
        prenom: newStudent.prenom.trim(),
        email: newStudent.email.trim().toLowerCase(),
        ref: generatedRef.trim().toUpperCase(),
        pseudo: `${newStudent.prenom.trim()}.${newStudent.nom.trim()}`,
        role: "student",
      });
      // One-time password generated by the server, shown once to hand over.
      setRegisterDone({ ref: data.user?.ref, password: data.temporary_password });
      setNewStudent({ nom: "", prenom: "", email: "" });
      setGeneratedRef("STD2");
      setEmailError("");
      showToast("Étudiant inscrit avec succès !");
    } catch (err) {
      showToast(err.response?.data?.error || "Erreur lors de l'inscription", "error");
    } finally {
      setRegisterLoading(false);
    }
  };

  const handleCopy = (id, code) => {
    navigator.clipboard.writeText(code);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const allTabs = [
    ...TABS,
    { key: "new-student", label: "Nouveau étudiant", icon: faUserPlus },
    { key: "ues", label: "UEs", icon: faCode}
  ];

  const renderRoleBadge = (role) => {
    const cfg = ROLE_CONFIG[role];
    if (!cfg) return null;
    return (
      <span className={`inline-flex items-center gap-1 text-xs font-medium px-2.5 py-1 rounded-full border ${cfg.color}`}>
        <FontAwesomeIcon icon={cfg.icon} className="text-[10px]" />
        {cfg.label}
      </span>
    );
  };

  return (
    <div className="flex h-app bg-surface overflow-hidden">
      <Sidebar />
      {toast && (
        <Toast
          key={toast.id}
          message={toast.message}
          type={toast.type}
          onClose={() => setToast(null)}
        />
      )}
      <main className="flex-1 flex flex-col min-h-0 min-w-0 safe-x safe-top safe-bottom">
        <div ref={mainRef} className="flex-1 overflow-y-auto overflow-x-hidden">
          <div className="relative">
            <div className="relative">
              {/* Hero */}
              <div className="px-4 sm:px-6 lg:px-8 pt-6">
                <div className="max-w-7xl mx-auto w-full">
                  <div className="bg-navy rounded-2xl px-6 py-7 sm:px-8">
                    <p className="text-white/40 text-[11px] uppercase tracking-[0.1em] font-medium">
                      Administration
                    </p>
                    <h1 className="text-white text-xl sm:text-2xl font-bold tracking-tight mt-2.5">
                      Panneau d'administration<span className="text-gold">.</span>
                    </h1>
                    <p className="text-white/50 text-sm mt-2 leading-relaxed">
                      Gestion des utilisateurs et des accès
                    </p>
                  </div>
                </div>
              </div>

              {/* Content */}
              <div className="px-4 sm:px-6 lg:px-8 pt-4 pb-6 sm:pb-8">
                <div className="max-w-7xl mx-auto w-full">

          {/* Stats */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
            <StatCard icon={faUsers} label="Utilisateurs" value={stats?.total_users} color="bg-navy/10 text-navy" />
            <StatCard icon={faComments} label="Messages" value={stats?.total_messages} color="bg-purple-100 text-purple-600" />
          </div>

          {/* Tabs */}
          <div className="flex items-center justify-between gap-3 mb-6 flex-wrap">
            <div className="flex gap-1.5 flex-wrap bg-white p-1.5 rounded-2xl border border-gray-100">
              {allTabs.map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.key}
                    type="button"
                    onClick={() => setTab(t.key)}
                    className={`flex items-center gap-2 px-4 py-2.5 rounded-xl text-sm font-medium transition-all duration-200 ${
                      tab === t.key
                        ? "bg-navy text-white"
                        : "text-navy hover:bg-surface"
                    }`}
                  >
                    <FontAwesomeIcon icon={Icon} className="text-sm" />
                    {t.label}
                  </button>
                );
              })}
            </div>

            {tab === "users" && (
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowInvModal(true)}
                  className="btn-primary"
                >
                  <FontAwesomeIcon icon={faPlus} className="text-xs" />
                  <span className="hidden sm:inline">Invitation</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowBulkModal(true)}
                  className="btn-primary"
                >
                  <FontAwesomeIcon icon={faMagic} className="text-xs" />
                  <span className="hidden sm:inline">Multiple</span>
                </button>
              </div>
            )}
          </div>

          {/* Tab Content */}
          {tab === "users" && (
            <>
              <div className="flex flex-col sm:flex-row gap-3 mb-4">
                <div className="relative flex-1">
                  <FontAwesomeIcon icon={faSearch} className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400 text-sm pointer-events-none" />
                  <input
                    className="input-field pl-10"
                    placeholder="Rechercher réf., pseudo, email..."
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                  />
                </div>
                <select
                  className="input-field sm:w-40"
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                >
                  <option value="">Tous les rôles</option>
                  <option value="student">Étudiant</option>
                  <option value="teacher">Professeur</option>
                  <option value="admin">Admin</option>
                  <option value="bde">BDE</option>
                </select>
              </div>

              {loading && (
                <div className="flex justify-center py-16">
                  <div className="flex flex-col items-center gap-3">
                    <div className="w-10 h-10 border-4 border-navy border-t-gold rounded-full animate-spin" />
                    <p className="text-sm text-gray-400 font-medium">Chargement des utilisateurs...</p>
                  </div>
                </div>
              )}

              {!loading && (
                <>
                  {/* Desktop Table */}
                  <div className="hidden md:block bg-white rounded-2xl border border-gray-100 overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-gray-100 bg-[#F6F7F8]">
                            {["Réf.", "Nom", "Email", "Pseudo", "Niv.", "Rôle", "Inscrit le", ""].map((h) => (
                              <th key={h} className="text-left py-3.5 px-4 text-[11px] font-medium text-navy/50 uppercase tracking-[0.1em] whitespace-nowrap">
                                {h}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {users.map((u) => (
                            <tr key={u.id} className="border-b border-surface last:border-0 hover:bg-surface transition-colors duration-150">
                              <td className="py-3.5 px-4 font-semibold text-navy whitespace-nowrap">{u.ref}{u.suspended_at && suspendedBadge}</td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <span className="text-gray-700">{u.prenom} {u.nom}</span>
                              </td>
                              <td className="py-3.5 px-4">
                                {editingEmailId === u.id ? (
                                  <div className="flex items-center gap-1">
                                    <input
                                      type="email"
                                      maxLength={LIMITS.email}
                                      value={editEmailValue}
                                      onChange={(e) => setEditEmailValue(e.target.value)}
                                      className="input-field text-xs py-1 px-2 w-40"
                                      autoFocus
                                      onKeyDown={(e) => {
                                        if (e.key === "Enter") handleEmailSave(u.id);
                                        if (e.key === "Escape") setEditingEmailId(null);
                                      }}
                                    />
                                    <button onClick={() => handleEmailSave(u.id)} className="text-green-500 hover:text-green-600 px-1 transition">
                                      <FontAwesomeIcon icon={faCheck} size="xs" />
                                    </button>
                                    <button onClick={() => setEditingEmailId(null)} className="text-red-400 hover:text-red-500 px-1 transition">
                                      <FontAwesomeIcon icon={faTimes} size="xs" />
                                    </button>
                                  </div>
                                ) : (
                                  <button
                                    onClick={() => { setEditingEmailId(u.id); setEditEmailValue(u.email); }}
                                    className="text-gray-500 hover:text-navy transition text-left text-xs flex items-center gap-1 group"
                                    title="Cliquer pour modifier"
                                  >
                                    <FontAwesomeIcon icon={faEnvelope} className="text-[10px] text-gray-300 group-hover:text-navy transition" />
                                    {u.email}
                                  </button>
                                )}
                              </td>
                              <td className="py-3.5 px-4 text-gray-500 text-xs">{u.pseudo}</td>
                              <td className="py-3.5 px-4">
                                {u.role === "teacher" ? (
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    {Array.isArray(u.ues) && u.ues.length > 0 ? (
                                      u.ues.map((ue) => (
                                        <span key={ue} className="text-[10px] font-medium px-2 py-0.5 rounded-full bg-purple-100 text-purple-700">
                                          {ue}
                                        </span>
                                      ))
                                    ) : (
                                      <span className="text-xs text-gray-300 italic">Aucune</span>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => setSelectedTeacherForUes(u)}
                                      className="text-xs font-medium text-navy hover:text-navy-dark transition underline ml-1"
                                      title="Gérer les UEs de cet enseignant"
                                    >
                                      Gérer
                                    </button>
                                  </div>
                                ) : (
                                  <span className="text-xs text-gray-300">—</span>
                                )}
                              </td>
                              <td className="py-3.5 px-4">
                                <select
                                  value={u.role}
                                  onChange={(e) => handleRoleChange(u.id, e.target.value)}
                                  disabled={u.id === user.id}
                                  className="text-xs font-medium px-2 py-1 rounded-xl border-0 focus:outline-none cursor-pointer bg-transparent"
                                  style={{ color: ROLE_CONFIG[u.role]?.color.split(" ")[1] }}
                                >
                                  <option value="admin">Admin</option>
                                  <option value="bde">BDE</option>
                                  <option value="teacher">Professeur</option>
                                  <option value="student">Étudiant</option>
                                </select>
                              </td>
                              <td className="py-3.5 px-4 text-gray-400 text-xs whitespace-nowrap">
                                {new Date(u.created_at).toLocaleDateString("fr-FR")}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                {u.id !== user.id && renderTwoFactorButton(u, "text-gray-400 hover:text-navy transition p-1.5 rounded-xl")}
                                {u.id !== user.id && renderSuspensionButton(u, "text-gray-400 hover:text-navy transition p-1.5 rounded-xl")}
                                {u.id !== user.id && user.role === "developer" && (
                                  <button
                                    type="button"
                                    onClick={() => setConfirmState({
                                      title: "Supprimer cet utilisateur ?",
                                      message: `${u.ref} — ${u.prenom} ${u.nom}. Ses données personnelles sont effacées tout de suite et pour toujours. Ses messages et publications restent, signés « Compte supprimé ».`,
                                      confirmLabel: "Supprimer",
                                      confirmColor: "red",
                                      icon: faTrash,
                                      onConfirm: () => { handleDelete(u.id, u.ref); setConfirmState(null); },
                                      onCancel: () => setConfirmState(null),
                                    })}
                                    className="text-gray-400 hover:text-rose-600 transition p-1.5 rounded-xl"
                                    title="Supprimer"
                                  >
                                    <FontAwesomeIcon icon={faTrash} />
                                  </button>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Mobile Cards */}
                  <div className="md:hidden flex flex-col gap-3">
                    {users.map((u) => (
                      <div key={u.id} className="bg-white rounded-2xl border border-gray-100 p-4">
                        <div className="flex items-center justify-between mb-3">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-navy text-sm">{u.ref}</span>
                            {u.suspended_at && suspendedBadge}
                          </div>
                          {renderRoleBadge(u.role)}
                        </div>
                        <p className="text-sm text-gray-700 font-medium mb-2">{u.prenom} {u.nom}</p>
                        <div className="space-y-1.5 mb-3">
                          {editingEmailId === u.id ? (
                            <div className="flex items-center gap-1">
                              <input
                                type="email"
                                maxLength={LIMITS.email}
                                value={editEmailValue}
                                onChange={(e) => setEditEmailValue(e.target.value)}
                                className="input-field text-xs py-1 px-2 flex-1"
                                autoFocus
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") handleEmailSave(u.id);
                                  if (e.key === "Escape") setEditingEmailId(null);
                                }}
                              />
                              <button onClick={() => handleEmailSave(u.id)} className="text-green-500 text-xs p-1">
                                <FontAwesomeIcon icon={faCheck} />
                              </button>
                              <button onClick={() => setEditingEmailId(null)} className="text-red-400 text-xs p-1">
                                <FontAwesomeIcon icon={faTimes} />
                              </button>
                            </div>
                          ) : (
                            <button
                              onClick={() => { setEditingEmailId(u.id); setEditEmailValue(u.email); }}
                              className="text-xs text-gray-400 hover:text-navy transition flex items-center gap-1.5"
                            >
                              <FontAwesomeIcon icon={faEnvelope} className="text-[10px]" />
                              {u.email}
                            </button>
                          )}
                          {u.pseudo && (
                            <p className="text-xs text-gray-400">@{u.pseudo}</p>
                          )}
                        </div>
                        <div className="flex gap-2">
                          <select
                            value={u.role}
                            onChange={(e) => handleRoleChange(u.id, e.target.value)}
                            disabled={u.id === user.id}
                            className="input-field flex-1 text-xs py-1.5 px-3"
                          >
                            <option value="student">Étudiant</option>
                            <option value="teacher">Professeur</option>
                            <option value="admin">Admin</option>
                            <option value="bde">BDE</option>
                          </select>
                          {u.id !== user.id && renderTwoFactorButton(u, "px-3 py-1.5 bg-surface text-navy rounded-xl hover:bg-navy/10 transition")}
                          {u.id !== user.id && renderSuspensionButton(u, "px-3 py-1.5 bg-surface text-navy rounded-xl hover:bg-navy/10 transition")}
                          {u.id !== user.id && user.role === "developer" && (
                            <button
                              type="button"
                              onClick={() => setConfirmState({
                                title: "Supprimer cet utilisateur ?",
                                message: `${u.ref} — ${u.prenom} ${u.nom}. Ses données personnelles sont effacées tout de suite et pour toujours. Ses messages et publications restent, signés « Compte supprimé ».`,
                                confirmLabel: "Supprimer",
                                confirmColor: "red",
                                icon: faTrash,
                                onConfirm: () => { handleDelete(u.id, u.ref); setConfirmState(null); },
                                onCancel: () => setConfirmState(null),
                              })}
                              className="px-3 py-1.5 bg-red-50 text-red-500 rounded-xl hover:bg-red-100 transition"
                            >
                              <FontAwesomeIcon icon={faTrash} />
                            </button>
                          )}
                        </div>
                        <p className="text-[10px] text-gray-300 mt-2">
                          Inscrit le {new Date(u.created_at).toLocaleDateString("fr-FR")}
                        </p>
                      </div>
                    ))}
                  </div>

                  {/* Pagination */}
                  {userTotal > PAGE_SIZE && (
                    <div className="flex items-center justify-center gap-4 py-4 mt-2">
                      <button
                        type="button"
                        disabled={userPage === 0}
                        onClick={() => setUserPage((p) => Math.max(0, p - 1))}
                        className="btn-primary"
                      >
                        <FontAwesomeIcon icon={faAngleLeft} className="text-xs" />
                        Précédent
                      </button>
                      <span className="text-sm text-gray-500">
                        Page {userPage + 1} / {Math.ceil(userTotal / PAGE_SIZE)}
                        <span className="text-gray-300 ml-1">({userTotal} total)</span>
                      </span>
                      <button
                        type="button"
                        disabled={(userPage + 1) * PAGE_SIZE >= userTotal}
                        onClick={() => setUserPage((p) => p + 1)}
                        className="btn-primary"
                      >
                        Suivant
                        <FontAwesomeIcon icon={faAngleRight} className="text-xs" />
                      </button>
                    </div>
                  )}

                  {users.length === 0 && (
                    <div className="text-center py-16">
                      <div className="w-14 h-14 rounded-2xl bg-navy/5 flex items-center justify-center mx-auto mb-4">
                        <FontAwesomeIcon icon={faUsers} className="text-navy/30 text-2xl" />
                      </div>
                      <p className="text-gray-400 text-sm">Aucun utilisateur trouvé.</p>
                    </div>
                  )}
                </>
              )}
            </>
          )}

          {/* Nouveau étudiant */}
          {tab === "new-student" && (
            <div className="bg-white rounded-2xl border border-gray-100 p-6">
              <div className="flex items-center gap-3 mb-5">
                <div className="w-12 h-12 rounded-2xl bg-green-50 text-green-600 flex items-center justify-center">
                  <FontAwesomeIcon icon={faUserPlus} className="text-xl" />
                </div>
                <div>
                  <h2 className="font-bold text-navy text-base">Nouveau étudiant</h2>
                  <p className="text-xs text-gray-400">
                    Remplissez les informations de l'étudiant. L'email, le pseudo et le mot de passe sont générés automatiquement.
                  </p>
                </div>
              </div>

              {registerDone && (
                <div className="bg-green-50 border border-green-200 text-green-700 text-sm px-4 py-3 rounded-xl mb-4 flex items-center gap-2 animate-slide-up">
                  <FontAwesomeIcon icon={faCheckCircle} />
                  <span>
                    Étudiant {registerDone.ref} inscrit. Mot de passe temporaire (affiché une seule fois, à changer à la première connexion) :{" "}
                    <code className="font-mono font-semibold select-all">{registerDone.password}</code>
                  </span>
                </div>
              )}

              <form onSubmit={handleRegisterStudent} className="flex flex-col gap-4 max-w-lg">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="auth-label">Prénom</label>
                    <input className="input-field" placeholder="Jean" maxLength={LIMITS.name} value={newStudent.prenom} onChange={(e) => setNewStudent((prev) => ({ ...prev, prenom: e.target.value }))} required />
                  </div>
                  <div>
                    <label className="auth-label">Nom</label>
                    <input className="input-field" placeholder="Rakoto" maxLength={LIMITS.name} value={newStudent.nom} onChange={(e) => setNewStudent((prev) => ({ ...prev, nom: e.target.value }))} required />
                  </div>
                </div>

                <div>
                  <label className="auth-label">Référence STD</label>
                  <input className="input-field tracking-widest uppercase" placeholder={`STD${currentYear}001`} value={generatedRef} onChange={(e) => { const val = e.target.value.toUpperCase(); if (val.startsWith("STD2")) setGeneratedRef(val); }} required />
                  <p className="text-xs text-gray-400 mt-1">Le préfixe <strong>STD2</strong> est déjà saisi. Ajoutez le chiffre de l'année puis le numéro à 3 chiffres (ex: STD26001).</p>
                </div>

                <div>
                  <label className="auth-label">Email HEI</label>
                  <input type="email" className="input-field" placeholder="hei.prenom.nom@gmail.com" maxLength={LIMITS.email} value={newStudent.email} onChange={(e) => { setNewStudent((prev) => ({ ...prev, email: e.target.value })); if (emailError) setEmailError(""); }} required />
                  {emailError && <p className="text-xs text-red-500 mt-1 font-medium">{emailError}</p>}
                  <p className="text-xs text-gray-400 mt-1">Format obligatoire : <strong>hei.prenom.nom@gmail.com</strong></p>
                </div>

                {newStudent.prenom && newStudent.nom && generatedRef.length > 4 && (
                  <div className="bg-navy/[0.03] rounded-xl p-4 space-y-2 border border-navy/10">
                    <p className="text-xs font-medium text-navy/60 uppercase tracking-wide mb-2 flex items-center gap-1.5">
                      <FontAwesomeIcon icon={faMagic} className="text-[10px]" />
                      Informations générées automatiquement
                    </p>
                    <div className="grid grid-cols-[100px_1fr] gap-x-3 gap-y-1.5 text-sm">
                      <span className="text-gray-500 font-medium">Pseudo</span>
                      <span className="text-navy text-xs font-medium bg-navy/5 px-2 py-0.5 rounded">{newStudent.prenom}.{newStudent.nom}</span>
                      <span className="text-gray-500 font-medium">Mot de passe</span>
                      <span className="text-navy text-xs font-medium bg-navy/5 px-2 py-0.5 rounded">Généré par le serveur à l'inscription</span>
                    </div>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={registerLoading || !generatedRef.trim()}
                  className="btn-gold mt-2 self-start"
                >
                  {registerLoading ? (
                    <FontAwesomeIcon icon={faSpinner} className="animate-spin" />
                  ) : (
                    <FontAwesomeIcon icon={faMagic} />
                  )}
                  Inscrire l'étudiant
                </button>
              </form>
            </div>
          )}

          {/* Invitations */}
          {tab === "invitations" && (
            <div className="flex flex-col gap-3">
              {invTotal > PAGE_SIZE && (
                <div className="flex items-center justify-center gap-4 py-2">
                  <button type="button" disabled={invPage === 0} onClick={() => setInvPage((p) => Math.max(0, p - 1))} className="btn-primary">
                    <FontAwesomeIcon icon={faAngleLeft} className="text-xs" />
                    Précédent
                  </button>
                  <span className="text-sm text-gray-500">Page {invPage + 1} / {Math.ceil(invTotal / PAGE_SIZE)} ({invTotal} total)</span>
                  <button type="button" disabled={(invPage + 1) * PAGE_SIZE >= invTotal} onClick={() => setInvPage((p) => p + 1)} className="btn-primary">
                    Suivant
                    <FontAwesomeIcon icon={faAngleRight} className="text-xs" />
                  </button>
                </div>
              )}

              {invitations.length === 0 && (
                <div className="text-center py-16">
                  <div className="w-14 h-14 rounded-2xl bg-navy/5 flex items-center justify-center mx-auto mb-4">
                    <FontAwesomeIcon icon={faTicket} className="text-navy/30 text-2xl" />
                  </div>
                  <p className="text-gray-400 text-sm">Aucune invitation générée.</p>
                </div>
              )}

              <div className="grid gap-3">
                {invitations.map((inv) => {
                  const expired = new Date(inv.expires_at) < new Date();
                  const multi = inv.max_uses > 1;
                  const full = inv.use_count >= inv.max_uses;
                  const isCopied = copiedId === inv.id;
                  return (
                    <div key={inv.id} className="bg-white rounded-2xl border border-gray-100 p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                          {/* The server keeps only a digest: the code is shown once, right after creation. */}
                          <span className="font-semibold text-navy text-lg tracking-widest">{inv.code || "••••••••"}</span>
                          <div className="flex gap-1.5 flex-wrap">
                            {full && !expired && <span className="bg-gray-100 text-gray-600 text-xs font-medium px-2 py-0.5 rounded-full border border-gray-200">Épuisé</span>}
                            {!full && expired && <span className="bg-red-50 text-red-500 text-xs font-medium px-2 py-0.5 rounded-full border border-red-200">Expiré</span>}
                            {!full && !expired && <span className="bg-gold/15 text-navy text-xs font-medium px-2 py-0.5 rounded-full border border-gold/20">Actif</span>}
                            {multi && <span className="bg-blue-50 text-blue-700 text-xs font-medium px-2 py-0.5 rounded-full border border-blue-200">{inv.use_count}/{inv.max_uses}</span>}
                            {renderRoleBadge(inv.role)}
                          </div>
                        </div>
                        <p className="text-xs text-gray-400">
                          {multi ? `${inv.use_count} utilisés sur ${inv.max_uses} — expire le ` : "Expire le "}
                          {new Date(inv.expires_at).toLocaleDateString("fr-FR")}
                        </p>
                      </div>
                      <div className="flex gap-2 shrink-0">
                        {inv.code && !full && !expired && (
                          <button
                            type="button"
                            onClick={() => handleCopy(inv.id, inv.code)}
                            className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-medium transition ${
                              isCopied ? "bg-green-100 text-green-600 border border-green-200" : "bg-navy/10 text-navy hover:bg-navy/20 border border-transparent"
                            }`}
                          >
                            <FontAwesomeIcon icon={isCopied ? faCheck : faCopy} />
                            {isCopied ? "Copié !" : "Copier"}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setConfirmState({
                            title: "Supprimer cette invitation ?",
                            message: `Code: ${inv.code}`,
                            confirmLabel: "Supprimer",
                            confirmColor: "red",
                            icon: faTrash,
                            onConfirm: () => { handleDeleteInvitation(inv.id); setConfirmState(null); },
                            onCancel: () => setConfirmState(null),
                          })}
                          className="px-3 py-2 bg-red-50 text-red-400 rounded-xl hover:bg-red-100 transition text-xs border border-red-100"
                        >
                          <FontAwesomeIcon icon={faTrash} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {tab === "ues" && (
            <div className="grid md:grid-cols-2 gap-6">
              <div className="bg-white rounded-2xl shadow-card p-6">
                <h2 className="font-bold text-navy text-base mb-4">Créer une nouvelle UE</h2>
                <form onSubmit={handleCreateCustomUe} className="space-y-4">
                  <div>
                    <label className="auth-label">Code UE</label>
                    <input
                      className="input-field uppercase"
                      placeholder="ex: PROG1, WEB2..."
                      maxLength={LIMITS.ue}
                      value={newUeCode}
                      onChange={(e) => setNewUeCode(e.target.value)}
                      required
                    />
                  </div>
                  <button type="submit" disabled={createUeLoading} className="btn-gold">
                    {createUeLoading ? <FontAwesomeIcon icon={faSpinner} className="animate-spin" /> : <FontAwesomeIcon icon={faPlus} />}
                    Ajouter l'UE
                  </button>
                </form>
              </div>

              <div className="bg-white rounded-2xl shadow-card p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <h2 className="font-bold text-navy text-base">
                    Liste des UEs ({customUes.length})
                  </h2>

</div>

                <div className="space-y-2 max-h-[400px] overflow-y-auto pr-1">
                  {customUes.length === 0 ? (
                    <div className="p-4 bg-surface rounded-xl text-center text-xs text-gray-400">
                      Aucune UE pour le moment.
                    </div>
                  ) : (
                    customUes.map((item) => (
                      <div
                        key={item.id}
                        className="flex items-center justify-between p-3 bg-surface rounded-xl border border-contact/50 hover:border-purple-200 transition"
                      >
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-navy text-sm">{item.ue}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setConfirmState({
                          title: "Supprimer cette UE ?",
                          message: `${item.ue} sera supprimé. Cette action est irréversible.`,
                          confirmLabel: "Supprimer",
                          confirmColor: "red",
                          icon: faTrash,
                          onConfirm: () => { handleDeleteCustomUe(item.id); setConfirmState(null); },
                          onCancel: () => setConfirmState(null),
                          })}
                          className="text-gray-400 hover:text-rose-600 transition p-1.5 rounded-xl"
                          title="Supprimer"
                        >
                          <FontAwesomeIcon icon={faTrash} />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Scroll to top */}
        {showTop && (
          <button
            type="button"
            onClick={() => mainRef.current?.scrollTo({ top: 0, behavior: "smooth" })}
            className="fixed bottom-[calc(env(safe-area-inset-bottom,0px)+1.5rem)]
                       right-[calc(env(safe-area-inset-right,0px)+1.5rem)]
                       w-11 h-11 rounded-xl bg-navy text-white flex items-center justify-center hover:bg-navy-dark transition-colors z-50"
            title="Remonter en haut"
          >
            <FontAwesomeIcon icon={faArrowUp} />
          </button>
        )}
      </main>

      {/* Invitation Modal */}
      {showInvModal && (
        <div className="fixed inset-0 bg-navy/40 z-50 flex items-center justify-center p-4 animate-fade-in">
      <div className="bg-white rounded-2xl shadow-modal p-6 w-full max-w-sm animate-slide-up">
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-navy/10 flex items-center justify-center">
                  <FontAwesomeIcon icon={faTicket} className="text-navy text-sm" />
                </div>
                <h3 className="font-bold text-navy text-base">Nouvelle invitation</h3>
              </div>
              <button type="button" onClick={() => setShowInvModal(false)} className="text-gray-400 hover:text-navy transition w-8 h-8 rounded-lg hover:bg-surface flex items-center justify-center">
                <FontAwesomeIcon icon={faTimes} />
              </button>
            </div>

            <p className="text-sm text-gray-400 mb-5">Le code sera valable <strong>7 jours</strong>.</p>

            {invError && (
              <div className="bg-red-50 border border-red-200 text-red-600 text-sm px-4 py-3 rounded-xl mb-4 flex items-center gap-2">
                <FontAwesomeIcon icon={faExclamationTriangle} />
                {invError}
              </div>
            )}

            <label className="text-[11px] font-medium text-navy/50 mb-2 block uppercase tracking-[0.1em]">Rôle de l'invité</label>
            <div className="flex gap-2 mb-5">
                  {["student", "teacher"].map((r) => (
                <button key={r} type="button" onClick={() => { setInvRole(r); setInvError(""); }}
                  className={`flex-1 py-3 rounded-xl text-sm font-medium border transition ${
                    invRole === r ? "bg-navy text-white border-navy shadow-md" : "bg-white text-navy border-contact hover:bg-surface"
                  }`}
                >
                  {ROLE_CONFIG[r].label}
                </button>
              ))}
            </div>

            <label className="text-[11px] font-medium text-navy/50 mb-2 block uppercase tracking-[0.1em]">Utilisations max</label>
            <input type="number" className="input-field mb-5" min={1} max={10000} value={invMaxUses} onChange={(e) => setInvMaxUses(Math.max(1, parseInt(e.target.value) || 1))} />

            <button type="button" onClick={handleCreateInvitation} disabled={invLoading} className="btn-primary w-full justify-center">
              {invLoading ? <FontAwesomeIcon icon={faSpinner} className="animate-spin" /> : <><FontAwesomeIcon icon={faMagic} /> Générer le code</>}
            </button>
          </div>
        </div>
      )}

      {/* Bulk Invitation Modal */}
      {showBulkModal && (
        <div className="fixed inset-0 bg-navy/40 z-50 flex items-center justify-center p-4 animate-fade-in">
          <div className="bg-white rounded-2xl shadow-modal p-6 w-full max-w-lg max-h-[85vh] flex flex-col animate-slide-up">
            <div className="flex items-center justify-between mb-5">
              <div className="flex items-center gap-3">
                <div className="w-9 h-9 rounded-xl bg-navy/10 flex items-center justify-center">
                  <FontAwesomeIcon icon={faMagic} className="text-navy text-sm" />
                </div>
                <h3 className="font-bold text-navy text-base">Génération multiple</h3>
              </div>
              <button type="button" onClick={() => { setShowBulkModal(false); setBulkCodes([]); setAllCopied(false); }} className="text-gray-400 hover:text-navy transition w-8 h-8 rounded-lg hover:bg-surface flex items-center justify-center">
                <FontAwesomeIcon icon={faTimes} />
              </button>
            </div>

            {bulkCodes.length === 0 ? (
              <>
                <p className="text-sm text-gray-400 mb-4">Générez jusqu'à <strong>1 000 codes</strong> en une seule fois. Chaque code sera valable <strong>7 jours</strong>.</p>

                {bulkError && <div className="bg-red-50 border border-red-200 text-red-600 text-sm px-4 py-3 rounded-xl mb-4">{bulkError}</div>}

                <label className="text-[11px] font-medium text-navy/50 mb-2 block uppercase tracking-[0.1em]">Rôle des invités</label>
                <div className="flex gap-2 mb-4">
              {["student", "teacher"].map((r) => (
                    <button key={r} type="button" onClick={() => { setBulkRole(r); setBulkError(""); }}
                      className={`flex-1 py-3 rounded-xl text-sm font-medium border transition ${
                        bulkRole === r ? "bg-navy text-white border-navy shadow-md" : "bg-white text-navy border-contact hover:bg-surface"
                      }`}
                    >
                      {ROLE_CONFIG[r].label}
                    </button>
                  ))}
                </div>

                <label className="text-[11px] font-medium text-navy/50 mb-2 block uppercase tracking-[0.1em]">Nombre de codes</label>
                <input type="number" className="input-field mb-4" min={1} max={1000} value={bulkCount} onChange={(e) => setBulkCount(Math.min(1000, Math.max(1, parseInt(e.target.value) || 1)))} />

                <label className="text-[11px] font-medium text-navy/50 mb-2 block uppercase tracking-[0.1em]">Utilisations max par code</label>
                <input type="number" className="input-field mb-6" min={1} max={10000} value={bulkMaxUses} onChange={(e) => setBulkMaxUses(Math.max(1, parseInt(e.target.value) || 1))} />

                <button type="button" onClick={async () => {
                  setBulkLoading(true); setBulkError("");
                  try {
                    const { data } = await api.post("/admin/invitations/bulk", { role: bulkRole, count: bulkCount, max_uses: bulkMaxUses });
                    setBulkCodes(data.codes); loadInvitations();
                  } catch (err) { setBulkError(err.response?.data?.error || "Erreur lors de la génération."); }
                  finally { setBulkLoading(false); }
                }} disabled={bulkLoading} className="btn-primary w-full justify-center">
                  {bulkLoading ? <FontAwesomeIcon icon={faSpinner} className="animate-spin" /> : <><FontAwesomeIcon icon={faMagic} /> Générer {bulkCount} code{bulkCount > 1 ? "s" : ""}</>}
                </button>
              </>
            ) : (
              <>
                <div className="bg-green-50 border border-green-200 text-green-700 text-sm px-4 py-3 rounded-xl mb-4 flex items-center gap-2">
                  <FontAwesomeIcon icon={faCheckCircle} />
                  {bulkCodes.length} code{bulkCodes.length > 1 ? "s" : ""} généré{bulkCodes.length > 1 ? "s" : ""} avec succès
                </div>

                <div className="flex-1 overflow-y-auto mb-4 space-y-2 custom-scrollbar">
                  {bulkCodes.map((inv) => (
                    <div key={inv.id} className="flex items-center justify-between bg-surface rounded-xl px-4 py-3 border border-contact/50">
                      <span className="font-semibold text-navy tracking-widest text-sm">{inv.code}</span>
                      {renderRoleBadge(inv.role)}
                    </div>
                  ))}
                </div>

                <div className="flex gap-2">
                  <button type="button" onClick={() => {
                    const text = bulkCodes.map((i) => i.code).join("\n");
                    navigator.clipboard.writeText(text); setAllCopied(true);
                    setTimeout(() => setAllCopied(false), 2000);
                  }} className={`flex-1 flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-medium transition ${
                    allCopied ? "bg-green-100 text-green-600 border border-green-200" : "btn-primary justify-center"
                  }`}>
                    <FontAwesomeIcon icon={allCopied ? faCheck : faCopy} />
                    {allCopied ? "Tous copiés !" : "Copier tous les codes"}
                  </button>
                  <button type="button" onClick={() => { setBulkCodes([]); setAllCopied(false); }} className="btn-primary flex-1 justify-center">
                    Générer encore
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {selectedTeacherForUes && (
        <TeacherUeModal
          teacher={selectedTeacherForUes}
          availableUes={customUes}
          onClose={() => setSelectedTeacherForUes(null)}
          onSave={handleSaveTeacherUes}
        />
      )}

      {/* Global Confirm Modal */}
      <ConfirmModal
        open={!!confirmState}
        title={confirmState?.title}
        message={confirmState?.message}
        confirmLabel={confirmState?.confirmLabel}
        confirmColor={confirmState?.confirmColor}
        icon={confirmState?.icon}
        onConfirm={confirmState?.onConfirm || (() => {})}
        onCancel={confirmState?.onCancel || (() => setConfirmState(null))}
      />
    </div>
  );
}