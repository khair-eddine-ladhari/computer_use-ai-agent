
type VerificationStatus = "verified" | "failed" | "unknown";

interface DesktopWindow {
  app: string;
  minimized: boolean;
  focused: boolean;
}

interface TerminalExecution {
  actionId: string | null;
  command: string;
  success: boolean;
  exitCode: number;
  output: string;
  clear: boolean;
  timestamp: number;
}

interface DesktopSnapshot {
  openWindows: DesktopWindow[];

  files: {
    path: string;
    contents: string[];
    selectedFile: string | null;
  } | null;

  terminal: {
    lastLines: string[];
    lastExecution?: TerminalExecution | null;
  } | null;
}

interface Action {
  id?: string;
  tool: string;
  args: Record<string, unknown>;
}

interface VerificationResult {
  status: VerificationStatus;
  message: string;
}

// ==========================================
// PATH NORMALIZATION
// ==========================================

function normalizePath(path: string): string {
  return path
    .split("/")
    .filter(Boolean)
    .join("/")
    .toLowerCase();
}

// ==========================================
// ACTION VERIFICATION
// ==========================================

export function verifyAction(
  action: Action,
  desktop: DesktopSnapshot,
  executionResult: "success" | "failed"
): VerificationResult {

  if (executionResult === "failed") {
    return {
      status: "failed",
      message: "Frontend reported action execution failure.",
    };
  }

  const windows = desktop.openWindows;

  switch (action.tool) {

    // ==========================================
    // VERIFY OPEN APPLICATION
    // ==========================================

    case "open_app": {
      const app = action.args.appId;

      if (typeof app !== "string") {
        return {
          status: "failed",
          message: "Invalid application identifier.",
        };
      }

      const found = windows.some(
        (w) => w.app === app
      );

      return {
        status: found ? "verified" : "failed",
        message: found
          ? `${app} is present in the desktop windows.`
          : `${app} was not found in the desktop windows.`,
      };
    }

    // ==========================================
    // VERIFY CLOSED APPLICATION
    // ==========================================

    case "close_app": {
      const app = action.args.appId;

      if (typeof app !== "string") {
        return {
          status: "failed",
          message: "Invalid application identifier.",
        };
      }

      const stillOpen = windows.some(
        (w) => w.app === app
      );

      return {
        status: stillOpen ? "failed" : "verified",
        message: stillOpen
          ? `${app} is still open.`
          : `${app} is no longer open.`,
      };
    }

    // ==========================================
    // VERIFY OPEN FOLDER
    // ==========================================

    case "open_folder": {
      const path = action.args.path;

      if (
        !Array.isArray(path) ||
        !path.every((p) => typeof p === "string")
      ) {
        return {
          status: "failed",
          message: "Invalid folder path.",
        };
      }

      const expected = normalizePath(path.join("/"));

      const filesOpen = windows.some(
        (w) => w.app === "files"
      );

      const matched =
        filesOpen &&
        typeof desktop.files?.path === "string" &&
        normalizePath(desktop.files.path) === expected;

      return {
        status: matched ? "verified" : "failed",
        message: matched
          ? `Folder ${path.join("/")} is open.`
          : `Folder ${path.join("/")} was not confirmed open.`,
      };
    }

    // ==========================================
    // VERIFY OPEN FILE
    // ==========================================

    case "open_file": {
      const path = action.args.path;
      const fileName = action.args.fileName;

      if (
        !Array.isArray(path) ||
        !path.every((p) => typeof p === "string") ||
        typeof fileName !== "string"
      ) {
        return {
          status: "failed",
          message: "Invalid file path or filename.",
        };
      }

      const filesOpen = windows.some(
        (w) => w.app === "files"
      );

      if (!filesOpen) {
        return {
          status: "failed",
          message: "The file explorer is not open.",
        };
      }

      if (
        !desktop.files ||
        typeof desktop.files.path !== "string"
      ) {
        return {
          status: "unknown",
          message: "File explorer evidence is missing.",
        };
      }

      const expectedPath = normalizePath(path.join("/"));
      const actualPath = normalizePath(desktop.files.path);

      const pathMatches = expectedPath === actualPath;

      const fileMatches =
        typeof desktop.files.selectedFile === "string" &&
        desktop.files.selectedFile.toLowerCase() ===
          fileName.toLowerCase();

      const fileExists =
        Array.isArray(desktop.files.contents) &&
        desktop.files.contents.some(
          (name) =>
            typeof name === "string" &&
            name.toLowerCase() === fileName.toLowerCase()
        );

      const verified =
        pathMatches && fileMatches && fileExists;

      return {
        status: verified ? "verified" : "failed",
        message: verified
          ? `File ${fileName} is selected in ${path.join("/")}.`
          : `File ${fileName} was not confirmed open.`,
      };
    }

    // ==========================================
    // VERIFY TERMINAL COMMAND
    // ==========================================

    case "run_command": {
      const command = action.args.command;

      if (
        typeof command !== "string" ||
        !command.trim()
      ) {
        return {
          status: "failed",
          message: "Invalid terminal command.",
        };
      }

      const terminalOpen = windows.some(
        (w) => w.app === "terminal"
      );

      if (!terminalOpen) {
        return {
          status: "failed",
          message: "The terminal is not open.",
        };
      }

      const execution = desktop.terminal?.lastExecution;

      if (!execution) {
        return {
          status: "unknown",
          message: "No terminal execution evidence available.",
        };
      }

      // Require the backend action identifier.
      if (!action.id) {
        return {
          status: "unknown",
          message: "Expected action ID is missing.",
        };
      }

      // Reject evidence belonging to another action.
      if (execution.actionId !== action.id) {
        return {
          status: "unknown",
          message: "Terminal execution action ID does not match.",
        };
      }

      // Validate the execution evidence.
      if (
        typeof execution.command !== "string" ||
        typeof execution.success !== "boolean" ||
        !Number.isInteger(execution.exitCode) ||
        typeof execution.output !== "string" ||
        typeof execution.clear !== "boolean" ||
        !Number.isFinite(execution.timestamp)
      ) {
        return {
          status: "unknown",
          message: "Invalid terminal execution evidence.",
        };
      }

      // Verify that the requested command was executed.
      if (execution.command.trim() !== command.trim()) {
        return {
          status: "failed",
          message: "Executed command does not match the requested command.",
        };
      }

      // Verify the actual command outcome.
      if (
        !execution.success ||
        execution.exitCode !== 0
      ) {
        return {
          status: "failed",
          message: `Command failed with exit code ${execution.exitCode}.`,
        };
      }

      // Additional verification for the clear command.
      if (command.trim() === "clear") {
        if (
          !execution.clear ||
          !Array.isArray(desktop.terminal?.lastLines) ||
          desktop.terminal.lastLines.length !== 0
        ) {
          return {
            status: "failed",
            message: "Terminal was not confirmed cleared.",
          };
        }
      }

      return {
        status: "verified",
        message: `Command "${command}" executed successfully with exit code 0.`,
      };
    }

    // ==========================================
    // TASK COMPLETION
    // ==========================================

    case "mark_task_complete": {
      return {
        status: "unknown",
        message: "Task completion requires verified execution evidence.",
      };
    }

    default:
      return {
        status: "unknown",
        message: `No verification rule for ${action.tool}.`,
      };
  }
}
