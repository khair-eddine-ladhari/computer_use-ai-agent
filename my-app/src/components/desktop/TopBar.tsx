
"use client";

import { useEffect, useState } from "react";

import {
  Wifi,
  Volume2,
  BatteryFull,
  LogOut,
  CircleUserRound,
} from "lucide-react";

import { useAuthStore } from "@/store/authStore";

export default function TopBar() {
  const [now, setNow] = useState<Date | null>(null);

  const user = useAuthStore((s) => s.user);
  const logout = useAuthStore((s) => s.logout);

  useEffect(() => {
    setNow(new Date());

    const interval = setInterval(
      () => setNow(new Date()),
      1000 * 30
    );

    return () => clearInterval(interval);
  }, []);

  const timeLabel = now
    ? now.toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

  const dateLabel = now
    ? now.toLocaleDateString([], {
        weekday: "short",
        day: "numeric",
        month: "short",
      })
    : "";

  return (
    <header className="chrome-panel fixed inset-x-0 top-0 z-50 flex h-10 items-center justify-between px-3 text-xs text-ink sm:px-5">

      {/* DATE AND TIME */}

      <div className="flex items-center gap-2 font-medium tracking-wide">
        <span>{dateLabel}</span>

        <span className="text-ink-muted">
          {timeLabel}
        </span>
      </div>

      {/* SYSTEM STATUS AND USER ACCOUNT */}

      <div className="flex items-center gap-3">

        {/* SYSTEM ICONS */}

        <div
          className="hidden items-center gap-3 text-ink-muted sm:flex"
          aria-label="System status"
        >
          <Wifi size={15} />
          <Volume2 size={15} />
          <BatteryFull size={15} />
        </div>

        <div className="hidden h-5 w-px bg-panel-border sm:block" />

        {/* USER ACCOUNT */}

        {user && (
          <div className="hidden items-center gap-2 sm:flex">

            <CircleUserRound
              size={16}
              className="text-ink-muted"
            />

            <span
              title={user.email}
              className="max-w-[120px] truncate text-xs text-ink"
            >
              {user.name}
            </span>

          </div>
        )}

        {/* LOGOUT BUTTON */}

        <button
          type="button"
          onClick={logout}
          aria-label="Logout"
          title="Sign out of your workspace"
          className="flex items-center gap-2 rounded-md border border-panel-border px-2.5 py-1 text-xs text-ink-muted transition-colors hover:border-red-500/30 hover:bg-red-500/10 hover:text-red-400"
        >
          <LogOut size={13} />

          <span className="hidden sm:inline">
            Logout
          </span>

        </button>

      </div>

    </header>
  );
}
