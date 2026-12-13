
"use client";

import Desktop from "@/components/desktop/Desktop";
import AuthForm from "@/components/auth/AuthForm";
import { useAuthStore } from "@/store/authStore";

export default function Home() {
  const token = useAuthStore((s) => s.token);

  if (!token) {
    return <AuthForm />;
  }

  return <Desktop />;
}
