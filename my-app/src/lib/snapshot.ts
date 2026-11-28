
import { useDesktopStore } from "@/store/desktopStore";
import { resolvePath } from "@/lib/fileSystem";
import type { AppId } from "@/agent/types";

// ==========================================
// TERMINAL EXECUTION SNAPSHOT
// ==========================================

export interface TerminalExecutionSnapshot {
  actionId: string | null;
  command: string;
  success: boolean;
  exitCode: number;
  output: string;
  clear: boolean;
  timestamp: number;
}

// ==========================================
// DESKTOP SNAPSHOT
// ==========================================

export interface DesktopSnapshot {
  openWindows: Array<{
    app: AppId;
    minimized: boolean;
    focused: boolean;
  }>;

  files: {
    path: string;
    contents: string[];
    selectedFile: string | null;
  } | null;

  terminal: {
    lastLines: string[];
    lastExecution: TerminalExecutionSnapshot | null;
  } | null;
}

const TERMINAL_LINES = 8;
const MAX_OUTPUT_LENGTH = 500;

// ==========================================
// CAPTURE DESKTOP STATE
// ==========================================

export function getDesktopSnapshot(): DesktopSnapshot {
  const s = useDesktopStore.getState();

  // Determine the currently focused window.
  const visible = s.windows.filter(
    (w) => !w.isMinimized
  );

  const top = visible.length
    ? visible.reduce((a, b) =>
        a.zIndex > b.zIndex ? a : b
      )
    : null;

  // ==========================================
  // APPLICATION WINDOWS
  // ==========================================

  const openWindows = s.windows.map((w) => ({
    app: w.appId,
    minimized: w.isMinimized,
    focused: top?.id === w.id,
  }));

  // ==========================================
  // FILE EXPLORER
  // ==========================================

  let files: DesktopSnapshot["files"] = null;

  if (s.windows.some((w) => w.appId === "files")) {
    const resolved = resolvePath(s.filesPath);

    files = {
      path: (resolved?.path ?? s.filesPath).join("/"),

      contents: (resolved?.node.children ?? []).map(
        (c) =>
          c.type === "folder"
            ? `${c.name}/`
            : c.name
      ),

      selectedFile: s.selectedFile,
    };
  }

  // ==========================================
  // TERMINAL STATE AND EXECUTION EVIDENCE
  // ==========================================

  let terminal: DesktopSnapshot["terminal"] = null;

  if (s.windows.some((w) => w.appId === "terminal")) {
    const execution = s.lastTerminalExecution;

    terminal = {
      lastLines: s.terminalHistory
        .slice(-TERMINAL_LINES)
        .map((line) =>
          (
            line.type === "input"
              ? `$ ${line.text}`
              : line.text
          ).slice(0, 200)
        ),

      lastExecution: execution
        ? {
            actionId: execution.actionId,
            command: execution.command,
            success: execution.success,
            exitCode: execution.exitCode,
            output: execution.output.slice(
              0,
              MAX_OUTPUT_LENGTH
            ),
            clear: execution.clear,
            timestamp: execution.timestamp,
          }
        : null,
    };
  }

  return {
    openWindows,
    files,
    terminal,
  };
}
