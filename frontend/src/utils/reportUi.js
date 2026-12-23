export const CATEGORIES = [
  { value: "bug", label: "Bug" },
  { value: "account_login", label: "Problème de compte / connexion" },
  { value: "security", label: "Problème de sécurité" },
  { value: "content_not_loading", label: "Contenu qui ne charge pas" },
  { value: "other", label: "Autre" },
];

export const CATEGORY_LABELS = Object.fromEntries(CATEGORIES.map((item) => [item.value, item.label]));

export const STATUS_LABELS = {
  received: "Reçu",
  in_progress: "En cours",
  resolved: "Résolu",
  closed: "Clôturé",
};

export const PRIORITY_LABELS = {
  low: "Basse",
  normal: "Normale",
  high: "Haute",
  urgent: "Urgente",
};

export const STATUS_STEPS = ["received", "in_progress", "resolved", "closed"];

export const STATUS_BADGES = {
  received: "bg-blue-50 text-blue-700 border-blue-200",
  in_progress: "bg-amber-50 text-amber-800 border-amber-200",
  resolved: "bg-green-50 text-green-700 border-green-200",
  closed: "bg-gray-100 text-gray-600 border-gray-200",
};

export const PRIORITY_BADGES = {
  low: "bg-gray-100 text-gray-600 border-gray-200",
  normal: "bg-blue-50 text-blue-700 border-blue-200",
  high: "bg-orange-50 text-orange-700 border-orange-200",
  urgent: "bg-red-50 text-red-700 border-red-200",
};

export function formatReportDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("fr-FR", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
