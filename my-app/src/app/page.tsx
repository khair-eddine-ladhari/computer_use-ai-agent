
"use client";

import { useEffect } from "react";

import Desktop from "@/components/desktop/Desktop";
import AuthForm from "@/components/auth/AuthForm";
import { useAuthStore } from "@/store/authStore";

export default function Home() {
  const token = useAuthStore((s) => s.token);
  const status = useAuthStore((s) => s.status);

  const restoreSession = useAuthStore(
    (s) => s.restoreSession
  );

  const logout = useAuthStore((s) => s.logout);

  useEffect(() => {
    void restoreSession();
  }, [restoreSession]);

  if (status === "checking") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#09090b] text-white">
        <div className="flex flex-col items-center gap-4">

          <div className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />

          <p className="text-sm text-white/60">
            Restoring your session...
          </p>

        </div>
      </main>
    );
  }

  if (status === "unavailable") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#09090b] text-white">
        <div className="flex flex-col items-center gap-4">

          <p>Unable to verify your session.</p>

          <button
            onClick={() => void restoreSession()}
            className="rounded-lg bg-white px-5 py-2 text-black"
          >
            Try again
          </button>

          <button
            onClick={logout}
            className="text-sm text-white/60"
          >
            Sign out
          </button>

        </div>
      </main>
    );
  }

  if (!token) {
    return <AuthForm />;
  }

  return <Desktop />;
}
