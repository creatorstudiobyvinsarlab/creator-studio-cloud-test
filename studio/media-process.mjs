// Keep ownership of the native process if the Studio server exits abruptly.
// Node's IPC channel closes on parent death, including on Windows.
import { execFile } from 'node:child_process';

let child;
process.once('disconnect', () => { child?.kill('SIGKILL'); });
process.once('message', ({ tool, args, cwd, expires }) => {
  const timeout = expires - Date.now();
  function finish(result) {
    if (process.connected) process.send(result, () => { if (process.connected) process.disconnect(); });
  }
  if (timeout <= 0) return finish({ error: 'Media processing time limit reached.', killed: true });
  child = execFile(tool, args, { cwd, timeout, killSignal: 'SIGKILL', windowsHide: true },
    (error, stdout) => finish(error
      ? { error: error.message, code: error.code, killed: error.killed }
      : { stdout }));
});
