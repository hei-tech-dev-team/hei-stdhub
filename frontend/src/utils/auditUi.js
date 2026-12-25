// Labels of the audit log. An action missing here is shown as recorded.
export const ACTION_LABELS = {
  "auth.login.failed": "Connexion échouée",
  "auth.login.locked": "Connexion bloquée",
  "auth.login.new_device": "Connexion d'un nouvel appareil",
  "rate_limit.hit": "Limite de requêtes atteinte",
  "auth.2fa.failed": "Code 2FA refusé",
  "auth.2fa.locked": "Codes 2FA bloqués",
  "auth.2fa.enabled": "2FA activée",
  "auth.2fa.disabled": "2FA désactivée",
  "auth.2fa.reset": "2FA réinitialisée",
  "auth.2fa.recovery_codes": "Codes de secours remplacés",
  "auth.2fa.recovery_used": "Code de secours utilisé",
  "user.role.update": "Rôle modifié",
  "user.role.upgrade": "Membre passé au BDE",
  "user.email.update": "Email modifié",
  "user.suspend": "Compte suspendu",
  "user.unsuspend": "Suspension levée",
  "user.sessions.view": "Sessions consultées",
  "user.sessions.revoke": "Déconnexion forcée",
  "user.delete": "Compte supprimé par un dev",
  "user.create_privileged": "Compte admin ou dev créé",
  "account.export": "Données téléchargées",
  "account.deactivate": "Compte désactivé",
  "account.delete": "Suppression de compte demandée",
  "account.delete.cancel": "Suppression de compte annulée",
  "account.erased": "Compte effacé",
  "invitation.create": "Invitation créée",
  "invitation.bulk_create": "Invitations créées en lot",
  "invitation.delete": "Invitation supprimée",
  "report.security.view": "Signalement de sécurité consulté",
  "report.update": "Signalement modifié",
  "report.reply": "Réponse à un signalement",
  "report.note": "Note interne ajoutée",
  "report.merge": "Signalements fusionnés",
  "suggestion.confirm": "Suggestions publiées",
  "suggestion.author.reveal": "Auteur anonyme révélé",
  "site.notice.set": "Annonce ou maintenance activée",
  "site.notice.clear": "Annonce ou maintenance retirée",
  "audit.export": "Journal exporté",
  "dev.request": "Requête d'un dev",
};

// `value` is an action or its beginning: "auth" matches every "auth.…".
export const ACTION_GROUPS = [
  { value: "auth", label: "Connexions et 2FA" },
  { value: "auth.login", label: "Connexions refusées ou nouvelles" },
  { value: "rate_limit", label: "Limites de requêtes" },
  { value: "user", label: "Gestion des membres" },
  { value: "account", label: "Comptes (par leur propriétaire)" },
  { value: "invitation", label: "Invitations" },
  { value: "report", label: "Signalements" },
  { value: "suggestion", label: "Suggestions" },
  { value: "site", label: "Annonces et maintenance" },
  { value: "dev.request", label: "Requêtes des devs" },
  { value: "audit", label: "Exports du journal" },
];

export const formatDetails = (details) =>
  Object.entries(details || {})
    .map(([key, value]) => `${key} : ${typeof value === "object" && value ? JSON.stringify(value) : value}`)
    .join(", ");
