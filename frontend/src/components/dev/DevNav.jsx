import { NavLink } from "react-router-dom";

const LINKS = [
  { to: "/dev/status", label: "État" },
  { to: "/dev/reports", label: "Signalements" },
  { to: "/dev/moderation", label: "Modération" },
  { to: "/dev/users", label: "Membres" },
  { to: "/dev/security", label: "Sécurité" },
  { to: "/dev/site", label: "Annonces" },
  { to: "/dev/audit", label: "Journal d'audit" },
];

export default function DevNav() {
  return (
    <nav aria-label="Console dev" className="flex flex-wrap gap-2 mb-5">
      {LINKS.map(({ to, label }) => (
        <NavLink
          key={to}
          to={to}
          className={({ isActive }) =>
            `px-4 py-2 rounded-xl text-sm font-medium transition-colors ${isActive ? "bg-navy text-white" : "bg-white text-navy hover:bg-navy/5"}`
          }
        >
          {label}
        </NavLink>
      ))}
    </nav>
  );
}
