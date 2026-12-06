// Fishbowl: a phone-first shell for SillyTavern.
//
// SillyTavern's own chat, message box and settings panels stay in the page and keep working, so
// every other add-on keeps working too. This file puts a new frame around them: a home screen
// with your chats, a slim header with a mute switch, and one menu for everything that used to
// sit in the row of icons across the top. All styling lives in fishbowl.css under body.fb-on.

const NAME = 'Fishbowl';
const KEY = 'fishbowl';
const DEFAULTS = Object.freeze({ enabled: true, dim: true, ttsWasOn: false });

// The mute switch is a small public contract, so any voice add-on can honour it:
// localStorage[MUTE_KEY] is '1' while muted, and MUTE_EVENT fires on window with detail.muted.
const MUTE_KEY = 'stVoiceMuted';
const MUTE_EVENT = 'st-voice-mute';

const PANELS = [
    { id: 'rightNavHolder', icon: 'fa-address-card', label: 'Characters', hint: 'Edit, create and import' },
    { id: 'persona-management-button', icon: 'fa-face-smile', label: 'Personas', hint: 'Who you speak as' },
    { id: 'ai-config-button', icon: 'fa-sliders', label: 'Model settings', hint: 'Reply length and sampling' },
    { id: 'sys-settings-button', icon: 'fa-plug', label: 'Connection', hint: 'Which model you are talking to' },
    { id: 'advanced-formatting-button', icon: 'fa-font', label: 'Prompt format', hint: 'System prompt and templates' },
    { id: 'WI-SP-button', icon: 'fa-book-atlas', label: 'Lorebooks', hint: 'World info' },
    { id: 'backgrounds-button', icon: 'fa-panorama', label: 'Backgrounds', hint: 'The picture behind the chat' },
    { id: 'user-settings-button', icon: 'fa-user-gear', label: 'App settings', hint: 'SillyTavern\'s own options' },
    { id: 'extensions-settings-button', icon: 'fa-cubes', label: 'Add-ons', hint: 'Extensions and their settings' },
];

const ctx = () => globalThis.SillyTavern.getContext();
const state = { mounted: false, tab: 'chats', query: '', previews: new Map(), previewsAt: 0, cleanup: [], sheetOpen: false };

function settings() {
    const all = ctx().extensionSettings;
    if (!all[KEY] || typeof all[KEY] !== 'object') all[KEY] = {};
    for (const [k, v] of Object.entries(DEFAULTS)) if (all[KEY][k] === undefined) all[KEY][k] = v;
    return all[KEY];
}

const save = () => ctx().saveSettingsDebounced();
const isPhone = () => !window.matchMedia('(min-width: 900px)').matches;

// ---------------------------------------------------------------- small helpers

function el(tag, props, ...kids) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(props ?? {})) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'text') node.textContent = v;
        else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
        else node.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid) node.append(kid);
    return node;
}

const icon = name => el('i', { class: `fa-solid ${name}`, 'aria-hidden': 'true' });

function iconButton(name, label, onclick, extra = '') {
    return el('button', { class: `fb-iconbtn ${extra}`.trim(), type: 'button', title: label, 'aria-label': label, onclick }, icon(name));
}

function thumb(type, file) {
    if (!file) return '';
    try {
        const c = ctx();
        if (typeof c.getThumbnailUrl === 'function') return c.getThumbnailUrl(type, file);
    } catch { /* fall through */ }
    return `/thumbnail?type=${type}&file=${encodeURIComponent(file)}`;
}

function listen(target, event, handler, options) {
    target.addEventListener(event, handler, options);
    state.cleanup.push(() => target.removeEventListener(event, handler, options));
}

function plain(text, max = 140) {
    return String(text ?? '').replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function when(ms) {
    if (!ms) return '';
    const d = new Date(ms);
    const now = new Date();
    const diff = now.getTime() - d.getTime();
    if (diff < 60e3) return 'now';
    if (diff < 3600e3) return `${Math.floor(diff / 60e3)}m`;
    if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    if (diff < 6 * 864e5) return d.toLocaleDateString([], { weekday: 'short' });
    return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

function bucket(ms) {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    if (ms >= start) return 'Today';
    if (ms >= start - 864e5) return 'Yesterday';
    if (ms >= start - 6 * 864e5) return 'This week';
    return 'Earlier';
}

/** When a saved chat was last written to, from whatever SillyTavern gives us. */
function chatTime(item) {
    const raw = item?.last_mes;
    if (typeof raw === 'number') return raw;
    try {
        const m = ctx().timestampToMoment?.(raw);
        if (m?.isValid?.()) return m.valueOf();
    } catch { /* fall through */ }
    const parsed = Date.parse(String(raw ?? ''));
    if (!Number.isNaN(parsed)) return parsed;
    const name = /(\d{4})-(\d{1,2})-(\d{1,2})\s*@\s*(\d{1,2})h\s*(\d{1,2})m/.exec(String(item?.file_name ?? ''));
    return name ? new Date(+name[1], +name[2] - 1, +name[3], +name[4], +name[5]).getTime() : 0;
}

function generating() {
    const stop = document.getElementById('mes_stop');
    return Boolean(stop) && getComputedStyle(stop).display !== 'none';
}

// ---------------------------------------------------------------- what is open

function chatIsOpen() {
    const c = ctx();
    return Boolean(c.chatId) && ((c.characterId !== undefined && c.characterId !== null) || Boolean(c.groupId));
}

function currentEntry() {
    const c = ctx();
    if (!chatIsOpen()) return null;
    if (c.groupId) {
        const g = (c.groups ?? []).find(x => String(x.id) === String(c.groupId));
        return g ? groupEntry(g) : null;
    }
    const ch = c.characters[c.characterId];
    return ch ? charEntry(ch, Number(c.characterId)) : null;
}

function charEntry(ch, index) {
    return { kind: 'char', key: `c:${ch.avatar}`, id: index, name: ch.name, avatar: ch.avatar, last: Number(ch.date_last_chat) || 0, chat: ch.chat };
}

function groupEntry(g) {
    return { kind: 'group', key: `g:${g.id}`, id: g.id, name: g.name, avatar: null, last: Number(g.date_last_chat) || 0, chat: g.chat_id };
}

function entries() {
    const c = ctx();
    const out = [];
    c.characters.forEach((ch, i) => { if (ch?.avatar) out.push(charEntry(ch, i)); });
    for (const g of c.groups ?? []) if (g?.id) out.push(groupEntry(g));
    return out;
}

// ---------------------------------------------------------------- views

function setView(view, { push = true } = {}) {
    const home = view === 'home';
    document.body.classList.toggle('fb-view-home', home);
    if (home) {
        renderHome();
        loadPreviews();
    } else if (push && isPhone() && history.state?.fb !== 'chat') {
        history.pushState({ fb: 'chat' }, '');
    }
}

function goHome() {
    if (isPhone() && history.state?.fb === 'chat') history.back();
    else setView('home');
}

function syncChat() {
    const open = chatIsOpen();
    document.body.classList.toggle('fb-nochat', !open);
    if (!open) setView('home');
    syncHeader();
    if (document.body.classList.contains('fb-view-home') || !isPhone()) renderHome();
}

// ---------------------------------------------------------------- header

let top = null;

function buildTop() {
    top = el('div', { id: 'fb-top' },
        iconButton('fa-chevron-left', 'Back to your chats', goHome, 'fb-nav'),
        el('button', { class: 'fb-who', type: 'button', title: 'Chat history', onclick: () => { const e = currentEntry(); if (e) showHistory(e); } },
            el('img', { class: 'fb-who-img', alt: '' }),
            el('span', { class: 'fb-who-text' }, el('span', { class: 'fb-who-name' }), el('span', { class: 'fb-who-sub' })),
        ),
        iconButton('fa-masks-theater', 'Speak as', showPersonas, 'fb-persona'),
        muteButton(),
        iconButton('fa-ellipsis', 'Menu', showMenu),
    );
    document.body.append(top);
}

function syncHeader() {
    if (!top) return;
    const e = currentEntry();
    const name = e?.name ?? NAME;
    const sub = e ? `You are ${ctx().name1 ?? 'you'}` : '';
    const img = top.querySelector('.fb-who-img');
    const src = e?.avatar ? thumb('avatar', e.avatar) : '';
    if (top.querySelector('.fb-who-name').textContent !== name) top.querySelector('.fb-who-name').textContent = name;
    if (top.querySelector('.fb-who-sub').textContent !== sub) top.querySelector('.fb-who-sub').textContent = sub;
    if (img.getAttribute('src') !== src) {
        if (src) img.setAttribute('src', src); else img.removeAttribute('src');
        img.style.visibility = src ? '' : 'hidden';
    }
}

// ---------------------------------------------------------------- mute

function isMuted() {
    try { return localStorage.getItem(MUTE_KEY) === '1'; } catch { return Boolean(globalThis.stVoiceMuted); }
}

function muteButton() {
    return iconButton('fa-volume-high', 'Voice', event => {
        setMuted(!isMuted());
        const button = event.currentTarget;
        button.classList.remove('fb-pop');
        void button.offsetWidth;
        button.classList.add('fb-pop');
    }, 'fb-mute');
}

function syncMute() {
    const muted = isMuted();
    for (const button of document.querySelectorAll('.fb-mute')) {
        button.classList.toggle('fb-muted-state', muted);
        button.setAttribute('aria-pressed', String(muted));
        const label = muted ? 'Voice is off. Tap to turn it back on.' : 'Voice is on. Tap to silence it.';
        button.title = label;
        button.setAttribute('aria-label', label);
        button.firstElementChild.className = `fa-solid ${muted ? 'fa-volume-xmark' : 'fa-volume-high'}`;
    }
}

function setBox(selector, on) {
    const box = document.querySelector(selector);
    if (box instanceof HTMLInputElement && box.checked !== on) box.click();
}

/** SillyTavern's built-in reader: stop it and empty its queue, and keep it off while muted. */
function hushBuiltIn(muted) {
    const s = settings();
    const tts = ctx().extensionSettings.tts;
    if (muted) {
        const control = document.getElementById('tts_media_control');
        if (control && /fa-stop/.test(control.className)) control.click();   // its own full stop: clears what is queued
        try { document.getElementById('tts_audio')?.pause(); } catch { /* nothing playing */ }
        try { globalThis.speechSynthesis?.cancel(); } catch { /* no system voice */ }
        if (tts?.enabled) {
            setBox('#tts_enabled', false);
            s.ttsWasOn = true;
            save();
        }
    } else if (s.ttsWasOn) {
        setBox('#tts_enabled', true);
        s.ttsWasOn = false;
        save();
    }
}

function announceMute(muted) {
    globalThis.stVoiceMuted = muted;
    window.dispatchEvent(new CustomEvent(MUTE_EVENT, { detail: { muted } }));
}

function setMuted(muted) {
    try { localStorage.setItem(MUTE_KEY, muted ? '1' : '0'); } catch { /* private window */ }
    announceMute(muted);
    hushBuiltIn(muted);
    syncMute();
}

// ---------------------------------------------------------------- home

let home = null;

function buildHome() {
    const search = el('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search your chats', autocomplete: 'off', oninput: event => { state.query = event.target.value; renderList(); } });
    home = el('div', { id: 'fb-home' },
        el('div', { class: 'fb-home-head' },
            el('div', { class: 'fb-brand', text: 'Chats' }),
            muteButton(),
            iconButton('fa-ellipsis', 'Menu', showMenu),
        ),
        el('label', { class: 'fb-search' }, icon('fa-magnifying-glass'), search),
        el('div', { class: 'fb-tabs', role: 'tablist' },
            el('button', { class: 'fb-tab', type: 'button', 'data-tab': 'chats', text: 'Recent', onclick: () => setTab('chats') }),
            el('button', { class: 'fb-tab', type: 'button', 'data-tab': 'all', text: 'All characters', onclick: () => setTab('all') }),
        ),
        el('div', { class: 'fb-list' }),
    );
    document.body.append(home, el('div', { id: 'fb-blank' }, icon('fa-comments'), el('div', { text: 'Pick a chat to get going' })));
}

function setTab(tab) {
    state.tab = tab;
    renderList({ animate: true });
}

function renderHome() {
    if (!home) return;
    renderList({ animate: true });
}

function row(e, index) {
    const sub = state.tab === 'chats'
        ? (state.previews.get(e.key) || '')
        : (e.last ? `Last chat ${when(e.last)}` : 'No chats yet');
    const current = currentEntry()?.key === e.key;
    const picture = e.avatar
        ? el('img', { src: thumb('avatar', e.avatar), alt: '', loading: 'lazy' })
        : el('div', { class: 'fb-ava' }, icon('fa-user-group'));
    const node = el('div', { class: `fb-row${current ? ' fb-current' : ''}`, role: 'button', tabindex: '0', style: `animation-delay:${Math.min(index, 10) * 18}ms` },
        picture,
        el('div', { class: 'fb-row-text' },
            el('div', { class: 'fb-row-top' }, el('div', { class: 'fb-row-name', text: e.name }), state.tab === 'chats' ? el('div', { class: 'fb-row-time', text: when(e.last) }) : null),
            sub ? el('div', { class: 'fb-row-sub', text: sub }) : null,
        ),
        e.kind === 'char' ? iconButton('fa-clock-rotate-left', `Earlier chats with ${e.name}`, event => { event.stopPropagation(); showHistory(e); }) : null,
    );
    node.addEventListener('click', () => openEntry(e));
    node.addEventListener('keydown', event => { if (event.key === 'Enter') openEntry(e); });
    return node;
}

let animTimer = null;
function renderList({ animate = false } = {}) {
    if (!home) return;
    for (const tab of home.querySelectorAll('.fb-tab')) tab.classList.toggle('fb-active', tab.dataset.tab === state.tab);
    const list = home.querySelector('.fb-list');
    // Rows rise in when the list is opened, not every time a new message refreshes it.
    if (animate) {
        list.classList.add('fb-anim');
        clearTimeout(animTimer);
        animTimer = setTimeout(() => list.classList.remove('fb-anim'), 600);
    }
    const query = state.query.trim().toLowerCase();
    let items = entries().filter(e => !query || e.name.toLowerCase().includes(query));
    const nodes = [];
    if (state.tab === 'chats') {
        items = items.filter(e => e.last > 0).sort((a, b) => b.last - a.last);
        let label = '';
        items.forEach((e, i) => {
            const b = bucket(e.last);
            if (b !== label) { label = b; nodes.push(el('div', { class: 'fb-group-label', text: b })); }
            nodes.push(row(e, i));
        });
        if (!items.length) nodes.push(el('div', { class: 'fb-empty-note', text: query ? 'No chats match that.' : 'No chats yet. Open "All characters" and pick someone to talk to.' }));
    } else {
        items.sort((a, b) => a.name.localeCompare(b.name));
        items.forEach((e, i) => nodes.push(row(e, i)));
        if (!items.length) nodes.push(el('div', { class: 'fb-empty-note', text: query ? 'No characters match that.' : 'No characters yet. Add one from the menu, under Characters.' }));
    }
    list.replaceChildren(...nodes);
}

async function loadPreviews(force = false) {
    if (!force && Date.now() - state.previewsAt < 20000) return;
    state.previewsAt = Date.now();
    try {
        const res = await fetch('/api/chats/recent', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ max: 100 }) });
        if (!res.ok) return;
        const map = new Map();
        for (const item of await res.json()) {
            const key = item.group ? `g:${item.group}` : `c:${item.avatar}`;
            if (!map.has(key)) map.set(key, plain(item.mes));
        }
        state.previews = map;
        renderList();
    } catch { /* the list still works without previews */ }
}

let refreshTimer = null;
function refreshSoon() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
        syncHeader();
        if (document.body.classList.contains('fb-view-home') || !isPhone()) {
            renderList();
            loadPreviews(true);
        } else {
            state.previewsAt = 0;
        }
    }, 500);
}

// ---------------------------------------------------------------- opening chats

async function openEntry(e, file) {
    if (generating()) {
        toastr.info('Wait for the reply to finish, or stop it first.', NAME);
        return;
    }
    closeSheet();
    closePanels();
    const c = ctx();
    try {
        if (e.kind === 'group') {
            if (String(c.groupId ?? '') !== String(e.id)) await c.executeSlashCommandsWithOptions(`/go ${JSON.stringify(e.name)}`);
            if (file && typeof c.openGroupChat === 'function') await c.openGroupChat(e.id, file);
        } else {
            const same = !c.groupId && c.characterId !== undefined && Number(c.characterId) === e.id && Boolean(c.chatId);
            if (!same) await c.selectCharacterById(e.id);
            if (file && ctx().characters[e.id]?.chat !== file) await ctx().openCharacterChat(file);
        }
        setView('chat');
        syncChat();
    } catch (error) {
        toastr.error(String(error?.message || error), `${NAME}: could not open that chat`);
    }
}

// ---------------------------------------------------------------- sheets

let sheet = null;
let scrim = null;

function buildSheet() {
    scrim = el('div', { id: 'fb-scrim', onclick: closeSheet });
    sheet = el('div', { id: 'fb-sheet', role: 'dialog', 'aria-modal': 'true' },
        el('div', { class: 'fb-grip' }),
        el('div', { class: 'fb-sheet-head' }, el('h3'), iconButton('fa-xmark', 'Close', closeSheet)),
        el('div', { class: 'fb-sheet-body' }),
    );
    document.body.append(scrim, sheet);
}

function openSheet(title, kids) {
    sheet.querySelector('h3').textContent = title;
    const body = sheet.querySelector('.fb-sheet-body');
    body.replaceChildren(...[kids].flat().filter(Boolean));
    body.scrollTop = 0;
    state.sheetOpen = true;
    scrim.classList.add('fb-show');
    sheet.classList.add('fb-show');
    return body;
}

function closeSheet() {
    if (!sheet) return;
    state.sheetOpen = false;
    scrim.classList.remove('fb-show');
    sheet.classList.remove('fb-show');
}

function item({ iconName, image, title, hint, checked, onclick }) {
    return el('button', { class: 'fb-item', type: 'button', onclick },
        image ? el('img', { src: image, alt: '', loading: 'lazy' }) : icon(iconName),
        el('span', { class: 'fb-item-text' }, el('div', { class: 'fb-item-title', text: title }), hint ? el('div', { class: 'fb-item-hint', text: hint }) : null),
        checked ? el('i', { class: 'fa-solid fa-check fb-check', 'aria-hidden': 'true' }) : null,
    );
}

function showMenu() {
    const e = currentEntry();
    const kids = [];
    if (e) {
        kids.push(item({ iconName: 'fa-pen-to-square', title: 'New chat', hint: `Start over with ${e.name}`, onclick: () => { closeSheet(); document.getElementById('option_start_new_chat')?.click(); } }));
        if (e.kind === 'char') kids.push(item({ iconName: 'fa-clock-rotate-left', title: 'Chat history', hint: `Earlier chats with ${e.name}`, onclick: () => showHistory(e) }));
        kids.push(item({ iconName: 'fa-masks-theater', title: 'Speak as', hint: `You are ${ctx().name1 ?? 'you'}`, onclick: showPersonas }));
        kids.push(el('div', { class: 'fb-sep' }));
    }
    for (const p of PANELS) {
        if (!document.getElementById(p.id)) continue;
        kids.push(item({ iconName: p.icon, title: p.label, hint: p.hint, onclick: () => { closeSheet(); openPanel(p.id); } }));
    }
    kids.push(el('div', { class: 'fb-sep' }));
    kids.push(item({ iconName: 'fa-arrow-rotate-left', title: 'Classic SillyTavern look', hint: 'Turn Fishbowl off. It comes back from Add-ons.', onclick: () => { closeSheet(); setEnabled(false); toastr.info('Fishbowl is off. Turn it back on under Extensions, in the Fishbowl section.', NAME, { timeOut: 8000 }); } }));
    openSheet('Menu', kids);
}

async function showHistory(e) {
    const newChat = el('button', { class: 'fb-pill-btn', type: 'button', style: 'margin:4px 12px 10px', onclick: async () => { closeSheet(); await openEntry(e); document.getElementById('option_start_new_chat')?.click(); } }, icon('fa-plus'), el('span', { text: 'New chat' }));
    const body = openSheet(e.name, [newChat, el('div', { class: 'fb-empty-note', text: 'Loading…' })]);
    if (e.kind !== 'char') {
        body.lastChild.textContent = 'Open the chat, then use SillyTavern\'s own chat list from the menu by the message box.';
        return;
    }
    try {
        const res = await fetch('/api/characters/chats', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ avatar_url: e.avatar }) });
        const data = res.ok ? await res.json() : [];
        const list = (Array.isArray(data) ? data : Object.values(data ?? {})).filter(x => x && x.file_name);
        list.sort((a, b) => chatTime(b) - chatTime(a));
        if (!state.sheetOpen) return;
        const active = ctx().characters[e.id]?.chat;
        const rows = list.map(chat => {
            const file = String(chat.file_name).replace(/\.jsonl$/i, '');
            const count = Number(chat.chat_items) || 0;
            return item({
                iconName: 'fa-message',
                title: `${when(chatTime(chat)) || file}${count ? ` · ${count} message${count === 1 ? '' : 's'}` : ''}`,
                hint: plain(chat.mes) || file,
                checked: file === active,
                onclick: () => openEntry(e, file),
            });
        });
        body.replaceChildren(newChat, ...(rows.length ? rows : [el('div', { class: 'fb-empty-note', text: 'No saved chats yet.' })]));
    } catch (error) {
        body.lastChild.textContent = `Could not load the chats. ${String(error?.message || error)}`;
    }
}

// ---------------------------------------------------------------- personas

function personas() {
    const map = ctx().powerUserSettings?.personas ?? {};
    return Object.entries(map).map(([file, name]) => ({ file, name: String(name) })).sort((a, b) => a.name.localeCompare(b.name));
}

function currentPersonaFile() {
    const selected = document.querySelector('#user_avatar_block .avatar-container.selected');
    return selected?.getAttribute('data-avatar-id') || selected?.getAttribute('imgfile') || '';
}

async function switchPersona(p) {
    closeSheet();
    const find = file => [...document.querySelectorAll('#user_avatar_block .avatar-container')].find(x => (x.getAttribute('data-avatar-id') || x.getAttribute('imgfile')) === file);
    const node = find(p.file);
    try {
        if (node) node.click();
        else await ctx().executeSlashCommandsWithOptions(`/persona mode=lookup ${JSON.stringify(p.file)}`);
    } catch (error) {
        toastr.error(String(error?.message || error), `${NAME}: could not switch`);
    }
    setTimeout(syncHeader, 300);
}

function showPersonas() {
    const current = currentPersonaFile();
    const name = ctx().name1;
    const list = personas();
    const rows = list.map(p => item({
        image: thumb('persona', p.file),
        title: p.name,
        checked: current ? p.file === current : p.name === name,
        onclick: () => switchPersona(p),
    }));
    rows.push(el('div', { class: 'fb-sep' }));
    rows.push(item({ iconName: 'fa-user-pen', title: 'Manage personas', hint: 'Add, rename, describe', onclick: () => { closeSheet(); openPanel('persona-management-button'); } }));
    openSheet('Speak as', rows.length > 2 ? rows : [el('div', { class: 'fb-empty-note', text: 'You have one persona so far.' }), ...rows]);
}

// ---------------------------------------------------------------- SillyTavern's panels

function openPanel(id) {
    const drawer = document.getElementById(id);
    const content = drawer?.querySelector('.drawer-content');
    if (content && !content.classList.contains('openDrawer')) drawer.querySelector('.drawer-toggle')?.click();
}

function closePanels() {
    for (const content of document.querySelectorAll('#top-settings-holder .drawer-content.openDrawer')) {
        content.closest('.drawer')?.querySelector('.drawer-toggle')?.click();
    }
}

function panelIsOpen() {
    return Boolean(document.querySelector('#top-settings-holder .drawer-content.openDrawer'));
}

/** Each panel gets a bar with a back button and a plain name, since its icon in the top row is gone. */
function dressPanels() {
    for (const p of PANELS) {
        const content = document.getElementById(p.id)?.querySelector('.drawer-content');
        if (!content || content.querySelector(':scope > .fb-sheetbar')) continue;
        content.prepend(el('div', { class: 'fb-sheetbar' },
            iconButton('fa-chevron-left', 'Back', () => document.getElementById(p.id)?.querySelector('.drawer-toggle')?.click()),
            el('div', { class: 'fb-sheet-title', text: p.label }),
        ));
    }
}

// ---------------------------------------------------------------- on and off

function mount() {
    if (state.mounted) return;
    state.mounted = true;
    document.body.classList.add('fb-on');
    document.body.classList.toggle('fb-dim', Boolean(settings().dim));
    buildTop();
    buildHome();
    buildSheet();
    dressPanels();
    syncMute();
    syncChat();

    listen(document, 'keydown', event => { if (event.key === 'Escape' && state.sheetOpen) closeSheet(); });
    listen(window, 'popstate', () => {
        if (state.sheetOpen) { closeSheet(); history.pushState({ fb: 'chat' }, ''); return; }
        if (panelIsOpen()) { closePanels(); history.pushState({ fb: 'chat' }, ''); return; }
        if (isPhone()) setView('home', { push: false });
    });
    listen(window, 'storage', event => { if (event.key === MUTE_KEY) { announceMute(isMuted()); syncMute(); } });
    const tick = setInterval(syncHeader, 2500);
    state.cleanup.push(() => clearInterval(tick));
}

function unmount() {
    if (!state.mounted) return;
    state.mounted = false;
    for (const off of state.cleanup.splice(0)) off();
    for (const id of ['fb-top', 'fb-home', 'fb-blank', 'fb-sheet', 'fb-scrim']) document.getElementById(id)?.remove();
    for (const bar of document.querySelectorAll('.fb-sheetbar')) bar.remove();
    document.body.classList.remove('fb-on', 'fb-dim', 'fb-view-home', 'fb-nochat');
    top = home = sheet = scrim = null;
}

function setEnabled(on) {
    settings().enabled = Boolean(on);
    save();
    if (on) mount(); else unmount();
    const box = document.getElementById('fb_enabled');
    if (box instanceof HTMLInputElement) box.checked = Boolean(on);
}

function buildSettings() {
    const host = document.getElementById('extensions_settings2') ?? document.getElementById('extensions_settings');
    if (!host || document.getElementById('fb_settings')) return;
    const s = settings();
    const enabled = el('input', { type: 'checkbox', id: 'fb_enabled' });
    enabled.checked = Boolean(s.enabled);
    enabled.addEventListener('change', () => setEnabled(enabled.checked));
    const dim = el('input', { type: 'checkbox', id: 'fb_dim' });
    dim.checked = Boolean(s.dim);
    dim.addEventListener('change', () => { s.dim = dim.checked; save(); document.body.classList.toggle('fb-dim', state.mounted && dim.checked); });
    host.append(el('div', { id: 'fb_settings' },
        el('div', { class: 'inline-drawer' },
            el('div', { class: 'inline-drawer-toggle inline-drawer-header' }, el('b', { text: 'Fishbowl' }), el('div', { class: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' })),
            el('div', { class: 'inline-drawer-content' },
                el('label', { class: 'checkbox_label' }, enabled, el('span', { text: 'Use the Fishbowl interface' })),
                el('label', { class: 'checkbox_label', title: 'Softens and darkens the picture behind the chat so the text is easy to read.' }, dim, el('span', { text: 'Soften the background behind the chat' })),
            ),
        ),
    ));
}

function start() {
    const c = ctx();
    const E = c.eventTypes ?? c.event_types;
    const on = (event, handler) => { if (event) c.eventSource.on(event, handler); };
    on(E.CHAT_CHANGED, () => { if (state.mounted) { if (chatIsOpen()) setView('chat'); syncChat(); } });
    for (const event of [E.MESSAGE_SENT, E.MESSAGE_RECEIVED, E.CHARACTER_EDITED, E.CHARACTER_DELETED, E.GROUP_UPDATED, E.CHARACTER_PAGE_LOADED]) {
        on(event, () => { if (state.mounted) refreshSoon(); });
    }
    on(E.SETTINGS_LOADED_AFTER, () => { if (state.mounted) dressPanels(); });

    buildSettings();
    // Tell any voice add-on where the switch stands, whichever of us loaded first.
    announceMute(isMuted());
    if (settings().enabled) {
        mount();
        if (isMuted()) hushBuiltIn(true);
    }
    console.log(`[${NAME}] ready`);
}

// Kept for a hot reload during development: take the old copy down before the new one goes up.
globalThis.fishbowl?.unmount?.();
globalThis.fishbowl = { mount, unmount, setEnabled, setMuted, isMuted };

start();
