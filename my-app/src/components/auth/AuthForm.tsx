
"use client";

import { useState, type FormEvent } from "react";
import { useAuthStore } from "@/store/authStore";

import {
  Terminal,
  ArrowRight,
  Eye,
  EyeOff,
  ShieldCheck,
  Loader2,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";

export default function AuthForm() {
  const [isRegister, setIsRegister] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();

    if (loading) return;

    setError("");
    setSuccess("");
    setLoading(true);

    try {
      if (isRegister) {
        await register(name, email, password);

        setIsRegister(false);
        setPassword("");
        setShowPassword(false);
        setSuccess("Account created. Please sign in.");
      } else {
        await login(email, password);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Authentication failed"
      );
    } finally {
      setLoading(false);
    }
  }

  function switchMode() {
    setIsRegister((value) => !value);
    setPassword("");
    setShowPassword(false);
    setError("");
    setSuccess("");
  }

  const inputClass =
    "w-full rounded-md border border-panel-border " +
    "bg-[#141414] px-3 py-3 font-mono text-sm text-ink " +
    "placeholder:text-ink-muted/50 outline-none " +
    "focus:border-accent transition-colors";

  const labelClass =
    "block mb-2 font-mono text-[11px] " +
    "tracking-wider text-ink-muted";

  return (
    <main className="flex h-dvh flex-col overflow-y-auto bg-[#141414] font-mono text-ink">

      {/* APPLICATION HEADER */}

      <header className="flex shrink-0 items-center justify-between border-b border-panel-border bg-[#252526] px-5 py-3">

        <div className="flex items-center gap-3">
          <Terminal
            size={18}
            className="text-accent"
          />

          <span className="text-sm font-medium">
            Computer Agent
          </span>
        </div>

        <span className="hidden text-xs text-ink-muted sm:block">
          Authentication
        </span>

      </header>

      {/* AUTHENTICATION WINDOW */}

      <div className="flex flex-1 items-center justify-center p-5 py-10">

        <section className="w-full max-w-md overflow-hidden rounded-xl border border-panel-border bg-panel shadow-2xl">

          {/* TERMINAL TITLE BAR */}

          <div className="flex items-center justify-between border-b border-panel-border bg-[#252526] px-4 py-3">

            <div className="flex gap-1.5">
              <span className="h-2.5 w-2.5 rounded-full bg-[#ff605c]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#ffbd44]" />
              <span className="h-2.5 w-2.5 rounded-full bg-[#00ca4e]" />
            </div>

            <span className="text-xs text-ink-muted">
              {isRegister ? "register.sh" : "login.sh"}
            </span>

            <Terminal
              size={14}
              className="text-ink-muted"
            />

          </div>

          {/* FORM CONTENT */}

          <div className="p-6 sm:p-8">

            <p className="mb-5 break-all text-xs text-accent">
              user@computer-agent:~$ {isRegister ? "register" : "login"}
            </p>

            <h1 className="text-2xl font-semibold tracking-tight text-[#eeeeee]">
              {isRegister
                ? "Create account"
                : "Welcome back."}
            </h1>

            <p className="mb-8 mt-3 text-xs leading-relaxed text-ink-muted">
              {isRegister
                ? "Initialize your AI workspace."
                : "Authenticate to access your AI workspace."}
            </p>

            <form
              onSubmit={handleSubmit}
              className="space-y-5"
            >

              {isRegister && (
                <div>
                  <label
                    htmlFor="auth-name"
                    className={labelClass}
                  >
                    FULL NAME
                  </label>

                  <input
                    id="auth-name"
                    className={inputClass}
                    placeholder="Your name"
                    aria-label="Full name"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    minLength={2}
                    maxLength={80}
                    required
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-email"
                  className={labelClass}
                >
                  EMAIL ADDRESS
                </label>

                <input
                  id="auth-email"
                  type="email"
                  className={inputClass}
                  placeholder="user@example.com"
                  aria-label="Email address"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  maxLength={254}
                  required
                />
              </div>

              <div>
                <label
                  htmlFor="auth-password"
                  className={labelClass}
                >
                  PASSWORD
                </label>

                <div className="relative">

                  <input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    className={`${inputClass} pr-12`}
                    placeholder="Enter password"
                    aria-label="Password"
                    autoComplete={
                      isRegister
                        ? "new-password"
                        : "current-password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    minLength={15}
                    maxLength={128}
                    required
                  />

                  <button
                    type="button"
                    aria-label={
                      showPassword
                        ? "Hide password"
                        : "Show password"
                    }
                    onClick={() =>
                      setShowPassword((value) => !value)
                    }
                    className="absolute inset-y-0 right-3 flex items-center text-ink-muted hover:text-white"
                  >
                    {showPassword
                      ? <EyeOff size={16} />
                      : <Eye size={16} />}
                  </button>

                </div>

                {isRegister && (
                  <p className="mt-2 text-[11px] text-ink-muted">
                    Minimum 15 characters.
                  </p>
                )}

              </div>

              {/* ERROR MESSAGE */}

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-red-500/20 bg-red-500/5 p-3 text-xs text-red-400"
                >
                  <AlertCircle
                    size={15}
                    className="shrink-0"
                  />

                  <span className="break-words">
                    {error}
                  </span>
                </div>
              )}

              {/* SUCCESS MESSAGE */}

              {success && (
                <div
                  role="status"
                  className="flex items-start gap-2 rounded-md border border-[#4ec9b0]/20 bg-[#4ec9b0]/5 p-3 text-xs text-[#4ec9b0]"
                >
                  <CheckCircle2
                    size={15}
                    className="shrink-0"
                  />

                  {success}
                </div>
              )}

              {/* SUBMIT BUTTON */}

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-3 rounded-md bg-accent py-3 text-sm font-medium text-white transition-colors hover:bg-accent-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                {loading ? (
                  <>
                    <Loader2
                      size={16}
                      className="animate-spin"
                    />

                    Please wait...
                  </>
                ) : (
                  <>
                    {isRegister
                      ? "Create account"
                      : "Sign in"}

                    <ArrowRight size={16} />
                  </>
                )}
              </button>

            </form>

            {/* SWITCH LOGIN / REGISTER */}

            <div className="mt-7 border-t border-panel-border pt-6">

              <button
                type="button"
                disabled={loading}
                onClick={switchMode}
                className="w-full text-center text-xs text-ink-muted transition-colors hover:text-[#3794ff]"
              >
                {isRegister
                  ? "Already have an account? Sign in"
                  : "Don't have an account? Create account"}
              </button>

            </div>

          </div>

          {/* TERMINAL STATUS BAR */}

          <div className="flex items-center justify-between border-t border-panel-border bg-[#252526] px-4 py-2 text-[10px] text-ink-muted">

            <div className="flex items-center gap-2">

              <ShieldCheck
                size={13}
                className="text-[#4ec9b0]"
              />

              Authentication required

            </div>

            <span>UTF-8</span>

          </div>

        </section>

      </div>

      {/* FOOTER */}

      <footer className="shrink-0 p-4 text-center text-[11px] text-ink-muted">
        Computer Use AI Agent / Authentication
      </footer>

    </main>
  );
}
