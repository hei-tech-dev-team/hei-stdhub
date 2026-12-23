import { useState } from "react";
import { useNavigate, Link } from "react-router-dom";
import { useAuth } from "../context/AuthContext";
import AuthShell from "../components/auth/AuthShell";
import { Eye, EyeOff, User, Lock, ArrowRight } from "lucide-react";
import { needsTwoFactor } from "../../../shared/permissions";
import { LIMITS } from "../../../shared/limits";

export default function LoginPage() {
  const { login, verifyLogin } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ ref: "", password: "" });
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const [challenge, setChallenge] = useState(null);
  const [code, setCode] = useState("");
  const [useRecovery, setUseRecovery] = useState(false);

  const set = (key, val) => setForm((f) => ({ ...f, [key]: val }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.ref.trim() || !form.password.trim()) {
      setError("Veuillez remplir tous les champs.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const data = await login(form.ref.trim(), form.password);
      if (data.two_factor_required) setChallenge(data.challenge);
      else navigate(needsTwoFactor(data.user) ? "/profile?2fa=required" : "/");
    } catch (err) {
      setError(
        err.response?.data?.error ||
          err.userMessage ||
          "Erreur de connexion, réessayez.",
      );
    } finally {
      setLoading(false);
    }
  };

  const backToPassword = () => {
    setChallenge(null);
    setCode("");
    setUseRecovery(false);
  };

  const handleCode = async (e) => {
    e.preventDefault();
    setLoading(true);
    setError("");
    try {
      await verifyLogin(challenge, code);
      navigate("/");
    } catch (err) {
      setError(err.response?.data?.error || err.userMessage || "Erreur de connexion, réessayez.");
      setCode("");
      if (err.response?.data?.code === "CHALLENGE_EXPIRED") backToPassword();
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      headline="Bon retour sur "
      headlineAccent="HEI STDhub"
      sub="Interagissez avec la tribu HEI sans modération, créez de nouvelles amitiés et renforcez les existantes."
      cardTitle="HEI TRIBU"
      cardSub="Mais sous un nouvel angle"
      title={challenge ? "Vérification" : "Connexion"}
      subtitle={
        !challenge
          ? "Entrez vos identifiants pour continuer"
          : useRecovery
            ? "Entrez l'un de vos codes de secours"
            : "Entrez le code affiché par votre application d'authentification"
      }
      footer={
        <p className="text-xs text-gray-400">
          Pas encore inscrit ?{" "}
          <Link to="/register" className="text-navy font-bold hover:underline">
            Créer un compte
          </Link>
        </p>
      }
    >
      {error && <div role="alert" className="auth-error">{error}</div>}

      {challenge ? (
        <form onSubmit={handleCode} className="flex flex-col gap-5">
          <div>
            <label className="auth-label" htmlFor="login-code">
              {useRecovery ? "Code de secours" : "Code à 6 chiffres"}
            </label>
            <input
              key={useRecovery ? "recovery" : "app"}
              id="login-code"
              autoFocus
              required
              autoComplete={useRecovery ? "off" : "one-time-code"}
              inputMode={useRecovery ? "text" : "numeric"}
              maxLength={LIMITS.twoFactorCode}
              className="input-field tracking-widest"
              placeholder={useRecovery ? "ABCDE-23456" : "123456"}
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </div>

          <button type="submit" disabled={loading} className="auth-submit">
            {loading ? "Vérification..." : "Vérifier"}
          </button>

          <div className="flex justify-between gap-4 text-xs font-medium text-navy">
            <button type="button" onClick={backToPassword} className="py-2 hover:underline">
              Retour
            </button>
            <button
              type="button"
              onClick={() => {
                setUseRecovery((v) => !v);
                setCode("");
                setError("");
              }}
              className="py-2 text-right hover:underline"
            >
              {useRecovery ? "Utiliser l'application" : "Utiliser un code de secours"}
            </button>
          </div>
        </form>
      ) : (
        <form onSubmit={handleSubmit} className="flex flex-col gap-5">
          <div>
            <label className="auth-label" htmlFor="login-identifier">Référence, email ou pseudo</label>
            <div className="relative">
              <User
                size={15}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400"
              />
              <input
                id="login-identifier"
                autoComplete="username"
                className="input-field pl-10"
                placeholder="STD25XXX, hei.prenom@gmail.com, pseudo..."
                value={form.ref}
                onChange={(e) => {
                  set("ref", e.target.value);
                  setError("");
                }}
              />
            </div>
          </div>

          <div>
            <label className="auth-label">Mot de passe</label>
            <div className="relative">
              <Lock
                size={15}
                className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-400"
              />
              <input
                type={showPwd ? "text" : "password"}
                className="input-field pl-10 pr-10"
                placeholder="••••••••"
                value={form.password}
                onChange={(e) => {
                  set("password", e.target.value);
                  setError("");
                }}
              />
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setShowPwd((p) => !p)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-navy transition"
              >
                {showPwd ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <div className="flex justify-end -mt-2">
            <Link
              to="/forgot-password"
              className="text-xs text-navy hover:underline font-medium"
            >
              Mot de passe oublié ?
            </Link>
          </div>

          <button type="submit" disabled={loading} className="auth-submit">
            {loading ? (
              "Connexion en cours..."
            ) : (
              <>
                <span>Se connecter</span>
                <ArrowRight size={16} />
              </>
            )}
          </button>
        </form>
      )}
    </AuthShell>
  );
}
