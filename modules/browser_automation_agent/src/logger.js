function write(level, message, meta) {
  const timestamp = new Date().toISOString();
  const suffix = meta === undefined ? "" : ` ${JSON.stringify(meta)}`;
  process.stdout.write(`[${timestamp}] ${level.toUpperCase()} ${message}${suffix}\n`);
}

export const logger = {
  info: (message, meta) => write("info", message, meta),
  warn: (message, meta) => write("warn", message, meta),
  error: (message, meta) => write("error", message, meta),
  debug: (message, meta) => {
    if (process.env.EDOX_AGENT_DEBUG === "1" || process.env.EDOX_AGENT_DEBUG === "true") {
      write("debug", message, meta);
    }
  },
};
