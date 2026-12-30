// Opens an address in the person's browser, on Windows, macOS, Linux and WSL.
import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';

/** The program that opens `url` and its arguments, or null where there is no browser to open (BROWSER=none, a machine with no screen). */
export function openerFor(url, { platform = process.platform, env = process.env, release = os.release() } = {}) {
  if (env.BROWSER === 'none') return null;
  if (platform === 'win32')
    return [
      path.win32.join(env.SystemRoot || env.SYSTEMROOT || 'C:\\Windows', 'System32', 'rundll32.exe'),
      ['url.dll,FileProtocolHandler', url],
    ];
  if (platform === 'darwin') return ['open', [url]];
  if (/microsoft/i.test(release)) return ['/mnt/c/Windows/System32/rundll32.exe', ['url.dll,FileProtocolHandler', url]];
  if (env.SSH_CONNECTION || !(env.DISPLAY || env.WAYLAND_DISPLAY)) return null;
  return ['xdg-open', [url]];
}

/** Whether a browser was asked to open it. */
export function openBrowser(url) {
  const o = openerFor(url);
  if (!o) return Promise.resolve(false);
  return new Promise((resolve) => {
    const p = spawn(o[0], o[1], { detached: true, stdio: 'ignore', windowsHide: true });
    p.on('error', () => resolve(false));
    p.on('exit', (code) => resolve(code === 0));
    setTimeout(() => resolve(true), 1500); // some stay with the browser they opened, and nothing else may keep this process
    p.unref();
  });
}
