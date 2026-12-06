// Fishbowl loader.
// SillyTavern loads extension scripts without a version tag, and a proxy in front of the server
// may keep old copies for hours. This loader never changes: it asks for the current version and
// loads the real code and styles with that version stamped on the URL.

const base = new URL('.', import.meta.url);
let version = String(Date.now());

try {
    const res = await fetch(new URL(`manifest.json?t=${Date.now()}`, base), { cache: 'no-store' });
    if (res.ok) version = (await res.json()).version || version;
} catch {
    // Fall back to a timestamp, which also defeats the cache.
}

const v = encodeURIComponent(version);

if (!document.getElementById('fishbowl-css')) {
    const link = document.createElement('link');
    link.id = 'fishbowl-css';
    link.rel = 'stylesheet';
    link.href = new URL(`fishbowl.css?v=${v}`, base).href;
    document.head.appendChild(link);
}

// The loading screen is still up while add-ons load: restyle it right away, before the main code.
let branded = false;
try { branded = localStorage.getItem('fishbowlBrand') === '1'; } catch { /* private window */ }
if (branded && !document.getElementById('fishbowl-splash-css')) {
    const splash = document.createElement('link');
    splash.id = 'fishbowl-splash-css';
    splash.rel = 'stylesheet';
    splash.href = `${new URL('splash.css', base).pathname}?v=${v}`;
    document.head.appendChild(splash);
}

await import(new URL(`app.js?v=${v}`, base).href);
