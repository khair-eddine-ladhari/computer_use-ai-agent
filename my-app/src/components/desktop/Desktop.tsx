
"use client";

import { useEffect, useRef } from "react";
import { MotionConfig } from "framer-motion";

import TopBar from "./TopBar";
import Dock from "./Dock";
import WindowManager from "./WindowManager";

import { useDesktopStore } from "@/store/desktopStore";

export default function Desktop() {
  const openApp = useDesktopStore((s) => s.openApp);

  const initialized = useRef(false);

  // Automatically open the Agent after login.
  useEffect(() => {
    if (initialized.current) return;

    initialized.current = true;

    openApp("agent");
  }, [openApp]);

  return (
    <MotionConfig reducedMotion="user">

      <main className="relative h-screen w-screen overflow-hidden">

        {/* TOP STATUS BAR */}
        <TopBar />

        {/* APPLICATION WINDOWS */}
        <div className="absolute inset-0 pt-10">
          <WindowManager />
        </div>

        {/* APPLICATION DOCK */}
        <Dock />

      </main>

    </MotionConfig>
  );
}
