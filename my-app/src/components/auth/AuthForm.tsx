
"use client";

import { useState, type FormEvent } from "react";
import { useAuthStore } from "@/store/authStore";
import { Bot } from "lucide-react";

export default function AuthForm() {
  const [isRegister, setIsRegister] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loading, setLoading] = useState(false);

  const login = useAuthStore((s) => s.login);
  const register = useAuthStore((s) => s.register);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    setSuccess("");
    setLoading(true);

    try {
      if (isRegister) {
        await register(name, email, password);
        setIsRegister(false);
        setPassword("");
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

  const inputClass =
    "w-full rounded-lg border border-neutral-700 " +
    "bg-neutral-900 px-4 py-3 text-white";

  return (
    <main className="flex min-h-screen items-center justify-center bg-[#141414] p-5">
      <div className="w-full max-w-md rounded-2xl border border-neutral-800 bg-[#1e1e1e] p-8 shadow-2xl">

        <div className="mb-8 text-center">
          <Bot
            size={42}
            className="mx-auto mb-4 text-white"
          />

          <h1 className="text-2xl font-semibold text-white">
            Computer Agent
          </h1>

          <p className="mt-2 text-sm text-neutral-400">
            {isRegister
              ? "Create your account"
              : "Sign in to your AI workspace"}
          </p>
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-4"
        >
          {isRegister && (
            <input
              className={inputClass}
              placeholder="Full name"
              aria-label="Full name"
              autoComplete="name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              minLength={2}
              maxLength={80}
              required
            />
          )}

          <input
            type="email"
            className={inputClass}
            placeholder="Email address"
            aria-label="Email address"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            maxLength={254}
            required
          />

          <input
            type="password"
            className={inputClass}
            placeholder="Password"
            aria-label="Password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete={
              isRegister
                ? "new-password"
                : "current-password"
            }
            minLength={15}
            maxLength={128}
            required
          />

          {error && (
            <p role="alert" className="text-sm text-red-400">
              {error}
            </p>
          )}

          {success && (
            <p role="status" className="text-sm text-green-400">
              {success}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-lg bg-[#007acc] py-3 font-medium text-white hover:bg-[#0e639c] disabled:opacity-50"
          >
            {loading
              ? "Please wait..."
              : isRegister
                ? "Create account"
                : "Sign in"}
          </button>
        </form>

        <button
          type="button"
          disabled={loading}
          onClick={() => {
            setIsRegister(!isRegister);
            setError("");
            setSuccess("");
            setPassword("");
          }}
          className="mt-6 w-full text-center text-sm text-neutral-400 hover:text-white"
        >
          {isRegister
            ? "Already have an account? Sign in"
            : "Don't have an account? Create account"}
        </button>

      </div>
    </main>
  );
}
