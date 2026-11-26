// Imported first by the CLI: hides Node's one-line ExperimentalWarning for node:sqlite so CLI
// output stays clean. All other warnings pass through unchanged.
const original = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const msg = typeof warning === "string" ? warning : warning.message;
  if (/SQLite is an experimental feature/.test(msg)) return;
  return (original as (...a: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;
