const $ = (id) => document.getElementById(id);
new EventSource('/alive'); // the update server stops by itself when this page closes

let prompt = null, done = false;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; show(); });
addEventListener('appinstalled', () => {
  $('install').hidden = true;
  $('next').textContent = 'Installed. You can close this page and open PDF View from the Start menu.';
});
$('install').onclick = async () => { await prompt.prompt(); };

function show() {
  if (!done) return;
  $('next').hidden = false;
  $('install').hidden = !prompt;
  $('next').textContent = prompt
    ? 'Install it to get its own window and Start menu entry.'
    : 'If PDF View is open, choose "Restart now" in its window. You can close this page.';
}

try {
  const wanted = await (await fetch('/build', { cache: 'no-store' })).text();
  const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
  await reg.update();
  const deadline = Date.now() + 30000;
  while (!(await caches.has(wanted)) || reg.installing || reg.waiting || reg.active?.state !== 'activated') {
    if (Date.now() > deadline) throw new Error('the new version did not finish copying');
    await new Promise((r) => setTimeout(r, 100));
  }
  // Added only now, so Chrome reads the new name and icons, not the previous version's.
  const manifest = document.createElement('link');
  manifest.rel = 'manifest';
  manifest.href = '/manifest.webmanifest';
  document.head.append(manifest);
  done = true;
  $('status').textContent = `Version ${wanted} is ready.`;
  show();
} catch (e) {
  $('status').textContent = `Update failed: ${e.message}. Run update.cmd again.`;
}
