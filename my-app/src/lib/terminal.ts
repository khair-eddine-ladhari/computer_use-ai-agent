
export interface TerminalCommandResult {
  command: string;
  success: boolean;
  exitCode: number;
  output: string;
  clear: boolean;
}

export function runCommand(
  command: string
): TerminalCommandResult {
  const cmd = command.trim();

  // Default successful execution result.
  const result: TerminalCommandResult = {
    command: cmd,
    success: true,
    exitCode: 0,
    output: "",
    clear: false,
  };

  switch (cmd) {
    case "":
      return result;

    case "help":
      return {
        ...result,
        output:
          "Available commands: help, whoami, date, ls, clear",
      };

    case "whoami":
      return {
        ...result,
        output: "user",
      };

    case "date":
      return {
        ...result,
        output: new Date().toString(),
      };

    case "ls":
      return {
        ...result,
        output: "Documents  Downloads  Pictures",
      };

    case "clear":
      return {
        ...result,
        clear: true,
      };

    default:
      return {
        ...result,
        success: false,
        exitCode: 127,
        output: `command not found: ${cmd}`,
      };
  }
}
