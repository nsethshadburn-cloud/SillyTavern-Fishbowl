// Fishbowl: a phone-first shell for SillyTavern.
//
// SillyTavern's own chat, message box and settings panels stay in the page and keep working, so
// every other add-on keeps working too. This file puts a new frame around them: a home screen
// with your chats, a slim header with a mute switch, and one menu for everything that used to
// sit in the row of icons across the top. All styling lives in fishbowl.css under body.fb-on.

const NAME = 'Fishbowl';
const KEY = 'fishbowl';
const DEFAULTS = Object.freeze({ enabled: true, dim: true, brand: true, ttsWasOn: false, tokenCountWasOn: false });

// Where this add-on's own files live, and the version stamp the loader gave us.
const BASE = new URL('.', import.meta.url);
const VERSION = new URL(import.meta.url).searchParams.get('v') || 'dev';
const asset = path => `${new URL(path, BASE).pathname}?v=${encodeURIComponent(VERSION)}`;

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
const state = { mounted: false, tab: 'chats', query: '', recent: null, recentAt: 0, cleanup: [], sheetOpen: false };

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

function setView(view) {
    const home = view === 'home';
    document.body.classList.toggle('fb-view-home', home);
    if (home) {
        renderHome();
        loadRecent();
    }
}

function goHome() {
    setView('home');
}

// ---------------------------------------------------------------- the phone's Back button
//
// Without help, Back on a phone leaves the whole app. A page may only keep Back once the person
// has touched it, and the browser skips history entries that were added without a touch, so
// nothing is added at load. The first touch arms one "inside the app" entry. Each Back we handle
// (close the sheet, close the settings page, go to the chat list) arms it again.

let leaveTimer = null;

function armBack() {
    if (!state.mounted || !isPhone() || leaveTimer) return;
    if (history.state?.fb !== 'in') history.pushState({ fb: 'in' }, '');
}

function visible(id) {
    const node = document.getElementById(id);
    return Boolean(node) && getComputedStyle(node).display !== 'none';
}

/** Back was pressed. Undo the innermost thing that is open; at the chat list, ask for a second press. */
function onBack() {
    if (!state.mounted || !isPhone()) return;
    if (state.sheetOpen) { closeSheet(); return armBack(); }
    const dialog = document.querySelector('dialog.popup[open]');
    const dismiss = dialog?.querySelector('.popup-button-cancel, .popup-button-close');
    if (dialog) {
        if (dismiss && getComputedStyle(dismiss).display !== 'none') dismiss.click();
        return armBack();
    }
    if (panelIsOpen()) { closePanels(); return armBack(); }
    if (visible('options')) { document.getElementById('options_button')?.click(); return armBack(); }
    if (visible('extensionsMenu')) { document.getElementById('extensionsMenuButton')?.click(); return armBack(); }
    if (!document.body.classList.contains('fb-view-home')) { setView('home'); return armBack(); }
    // On the chat list: a second Back within a moment really leaves. Until then nothing is armed.
    toastr.info('Press back again to leave', '', { timeOut: 2200, preventDuplicates: true });
    leaveTimer = setTimeout(() => { leaveTimer = null; armBack(); }, 2400);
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
            el('span', { class: 'fb-who-name' }),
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
    const label = top.querySelector('.fb-who-name');
    if (label.textContent !== name) label.textContent = name;
    const img = top.querySelector('.fb-who-img');
    const src = e ? picture(e) : '';
    if (img.getAttribute('src') !== src) {
        if (src) img.setAttribute('src', src); else img.removeAttribute('src');
        img.style.display = src ? '' : 'none';
    }
    const who = ctx().name1;
    const persona = top.querySelector('.fb-persona');
    if (persona && who) persona.title = `Speak as (now: ${who})`;
}

/** A group's own picture, unless it is SillyTavern's stand-in silhouette, which says nothing. */
function groupPicture(g) {
    const url = String(g?.avatar_url ?? '');
    return url && !/(^|\/)img\/ai4\.png$/.test(url) ? url : '';
}

/** One picture for a character or a group: its own, or the first member's. */
function picture(e) {
    if (e.avatar) return thumb('avatar', e.avatar);
    const g = e.kind === 'group' ? (ctx().groups ?? []).find(x => String(x.id) === String(e.id)) : null;
    if (groupPicture(g)) return groupPicture(g);
    return g?.members?.length ? thumb('avatar', g.members[0]) : '';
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
//
// Three lists. Chats: every one-on-one chat you have saved, newest first. Groups: every group chat,
// newest first. Characters: everyone, by name, for starting or picking up with someone.

let home = null;
const TABS = [['chats', 'Chats'], ['groups', 'Groups'], ['all', 'Characters']];

function buildHome() {
    const search = el('input', { type: 'search', placeholder: 'Search', 'aria-label': 'Search', autocomplete: 'off', oninput: event => { state.query = event.target.value; renderList(); } });
    home = el('div', { id: 'fb-home' },
        el('div', { class: 'fb-home-head' },
            el('div', { class: 'fb-brand', text: 'Chats' }),
            muteButton(),
            iconButton('fa-ellipsis', 'Menu', showMenu),
        ),
        el('label', { class: 'fb-search' }, icon('fa-magnifying-glass'), search),
        el('div', { class: 'fb-tabs', role: 'tablist' }, TABS.map(([id, label]) => el('button', { class: 'fb-tab', type: 'button', 'data-tab': id, text: label, onclick: () => setTab(id) }))),
        el('div', { class: 'fb-list' }),
    );
    document.body.append(home, el('div', { id: 'fb-blank' }, icon('fa-comments'), el('div', { text: 'Pick a chat to get going' })));
}

function setTab(tab) {
    state.tab = tab;
    renderList({ animate: true });
    home?.querySelector('.fb-list')?.scrollTo?.(0, 0);
}

function renderHome() {
    if (!home) return;
    renderList({ animate: true });
}

function avatarNode(e) {
    if (e.kind === 'group') {
        const g = (ctx().groups ?? []).find(x => String(x.id) === String(e.id));
        if (groupPicture(g)) return el('img', { src: groupPicture(g), alt: '', loading: 'lazy' });
        const members = (g?.members ?? []).slice(0, 2);
        if (members.length) return el('div', { class: `fb-ava-stack${members.length === 1 ? ' fb-one' : ''}` }, members.map(m => el('img', { src: thumb('avatar', m), alt: '', loading: 'lazy' })));
        return el('div', { class: 'fb-ava' }, icon('fa-user-group'));
    }
    return el('img', { src: thumb('avatar', e.avatar), alt: '', loading: 'lazy' });
}

function rowNode({ entry, title, sub, time, current, index, onopen, extra }) {
    const node = el('div', { class: `fb-row${current ? ' fb-current' : ''}`, role: 'button', tabindex: '0', style: `animation-delay:${Math.min(index, 10) * 18}ms` },
        avatarNode(entry),
        el('div', { class: 'fb-row-text' },
            el('div', { class: 'fb-row-top' }, el('div', { class: 'fb-row-name', text: title }), time ? el('div', { class: 'fb-row-time', text: time }) : null),
            sub ? el('div', { class: 'fb-row-sub', text: sub }) : null,
        ),
        extra ?? null,
    );
    node.addEventListener('click', onopen);
    node.addEventListener('keydown', event => { if (event.key === 'Enter') onopen(); });
    return node;
}

/** Every saved chat SillyTavern knows of, or (until that has loaded) the latest chat of each character and group. */
function savedChats() {
    if (state.recent) return state.recent;
    return entries().filter(e => e.last > 0 && e.chat).map(e => ({ kind: e.kind, avatar: e.avatar, groupId: e.kind === 'group' ? String(e.id) : '', file: String(e.chat), preview: '', time: e.last, count: 0 }));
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
    const all = entries();
    const nodes = [];
    if (state.tab === 'all') {
        const people = all.filter(e => e.kind === 'char' && (!query || e.name.toLowerCase().includes(query))).sort((a, b) => a.name.localeCompare(b.name));
        const here = currentEntry()?.key;
        people.forEach((e, i) => nodes.push(rowNode({
            entry: e, title: e.name, index: i, current: here === e.key,
            sub: e.last ? `Last chat ${when(e.last)}` : 'No chats yet',
            onopen: () => openEntry(e),
            extra: iconButton('fa-clock-rotate-left', `Earlier chats with ${e.name}`, event => { event.stopPropagation(); showHistory(e); }),
        })));
        if (!people.length) nodes.push(el('div', { class: 'fb-empty-note', text: query ? 'No characters match that.' : 'No characters yet. Add one from the menu, under Characters.' }));
    } else {
        const kind = state.tab === 'groups' ? 'group' : 'char';
        const byKey = new Map(all.map(e => [e.kind === 'group' ? `g:${e.id}` : `c:${e.avatar}`, e]));
        const open = chatIsOpen() ? { key: currentEntry()?.key, file: String(ctx().chatId) } : null;
        const chats = savedChats()
            .filter(x => x.kind === kind)
            .map(x => ({ ...x, entry: byKey.get(x.kind === 'group' ? `g:${x.groupId}` : `c:${x.avatar}`) }))
            .filter(x => x.entry && (!query || x.entry.name.toLowerCase().includes(query) || x.preview.toLowerCase().includes(query)))
            .sort((a, b) => b.time - a.time);
        let label = '';
        chats.forEach((x, i) => {
            const b = bucket(x.time);
            if (b !== label) { label = b; nodes.push(el('div', { class: 'fb-group-label', text: b })); }
            nodes.push(rowNode({
                entry: x.entry, title: x.entry.name, index: i,
                sub: x.preview || (x.count ? `${x.count} messages` : ''),
                time: when(x.time),
                current: Boolean(open) && open.key === x.entry.key && open.file === x.file,
                onopen: () => openEntry(x.entry, x.file),
            }));
        });
        if (!chats.length) {
            const none = kind === 'group' ? 'No group chats yet.' : 'No chats yet. Open Characters and pick someone to talk to.';
            nodes.push(el('div', { class: 'fb-empty-note', text: query ? 'Nothing matches that.' : none }));
        }
    }
    list.replaceChildren(...nodes);
}

async function loadRecent(force = false) {
    if (!force && Date.now() - state.recentAt < 20000) return;
    state.recentAt = Date.now();
    try {
        const res = await fetch('/api/chats/recent', { method: 'POST', headers: ctx().getRequestHeaders(), body: JSON.stringify({ max: 2000 }) });
        if (!res.ok) return;
        const out = [];
        for (const item of await res.json()) {
            const file = String(item?.file_name ?? '').replace(/\.jsonl$/i, '');
            if (!file) continue;
            const base = { file, preview: plain(item.mes), time: chatTime(item), count: Number(item.chat_items) || 0 };
            if (item.group) out.push({ kind: 'group', groupId: String(item.group), avatar: '', ...base });
            else if (item.avatar) out.push({ kind: 'char', avatar: item.avatar, groupId: '', ...base });
        }
        state.recent = out;
        renderList();
    } catch { /* the lists still work from what the page already knows */ }
}

let refreshTimer = null;
function refreshSoon() {
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
        syncHeader();
        if (document.body.classList.contains('fb-view-home') || !isPhone()) {
            renderList();
            loadRecent(true);
        } else {
            state.recentAt = 0;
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
            if (file && String(ctx().chatId ?? '') !== String(file) && typeof c.openGroupChat === 'function') await c.openGroupChat(e.id, file);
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
    dragToClose();
}

/** On a phone a sheet is pulled down to dismiss it, from its handle or from its list once that is at the top. */
function dragToClose() {
    const body = sheet.querySelector('.fb-sheet-body');
    let startY = 0;
    let startAt = 0;
    let dy = 0;
    let dragging = false;
    let fromList = false;
    const settle = () => { sheet.style.transition = ''; sheet.style.transform = ''; scrim.style.opacity = ''; };
    sheet.addEventListener('touchstart', event => {
        if (!isPhone() || !state.sheetOpen || event.touches.length !== 1) return;
        fromList = body.contains(event.target);
        if (fromList && body.scrollTop > 0) return;
        startY = event.touches[0].clientY;
        startAt = performance.now();
        dy = 0;
        dragging = true;
    }, { passive: true });
    sheet.addEventListener('touchmove', event => {
        if (!dragging) return;
        dy = event.touches[0].clientY - startY;
        if (dy <= (fromList ? 6 : 0)) { if (sheet.style.transform) settle(); return; }   // upward: the list scrolls as usual
        if (event.cancelable) event.preventDefault();
        sheet.style.transition = 'none';
        sheet.style.transform = `translateY(calc(-100% + ${Math.round(dy)}px))`;
        scrim.style.opacity = String(Math.max(0.15, 1 - dy / 420));
    }, { passive: false });
    const end = () => {
        if (!dragging) return;
        dragging = false;
        const speed = dy / Math.max(1, performance.now() - startAt);
        settle();
        if (dy > 96 || (dy > 28 && speed > 0.55)) closeSheet();
    };
    sheet.addEventListener('touchend', end);
    sheet.addEventListener('touchcancel', end);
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
    kids.push(item({ iconName: 'fa-unlock', title: 'Unstick the chat', hint: 'If a reply finished but you cannot send or swipe', onclick: () => { closeSheet(); unstick({ force: true }); } }));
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
    const none = el('div', { class: 'fb-empty-note', text: 'No persona matches that.', style: 'display:none' });
    const search = el('input', {
        type: 'search', placeholder: 'Search personas', 'aria-label': 'Search personas', autocomplete: 'off',
        oninput: event => {
            const query = event.target.value.trim().toLowerCase();
            let shown = 0;
            rows.forEach((row, i) => {
                const match = !query || list[i].name.toLowerCase().includes(query);
                row.style.display = match ? '' : 'none';
                if (match) shown++;
            });
            none.style.display = shown ? 'none' : '';
        },
    });
    const kids = [];
    if (list.length > 6) kids.push(el('label', { class: 'fb-search fb-sheet-search' }, icon('fa-magnifying-glass'), search));
    if (list.length < 2) kids.push(el('div', { class: 'fb-empty-note', text: 'You have one persona so far.' }));
    kids.push(...rows, none, el('div', { class: 'fb-sep' }));
    kids.push(item({ iconName: 'fa-user-pen', title: 'Manage personas', hint: 'Add, rename, describe', onclick: () => { closeSheet(); openPanel('persona-management-button'); } }));
    openSheet('Speak as', kids);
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

// ---------------------------------------------------------------- icon and loading screen
//
// The tab icon, the home-screen icon and the loading screen are swapped for Fishbowl's own.
// SillyTavern draws its loading screen long before any add-on runs, so the loading-screen styles
// are also handed to SillyTavern's Custom CSS as one managed line: that is applied the moment
// settings load, on every start, which is as early as an add-on can reach.

const BRAND_KEY = 'fishbowlBrand';
const CSS_BLOCK = /\/\* fishbowl-splash:start[\s\S]*?fishbowl-splash:end \*\/\n?/;
let brandUndo = null;

function splashImport() {
    return `/* fishbowl-splash:start (kept by the Fishbowl add-on: its loading screen) */\n@import url("${asset('splash.css')}");\n/* fishbowl-splash:end */\n`;
}

/** Keep exactly one up-to-date line for the loading screen at the top of SillyTavern's Custom CSS, or none. */
function syncCustomCss(on) {
    const power = ctx().powerUserSettings;
    if (!power) return;
    const current = String(power.custom_css ?? '');
    const rest = current.replace(CSS_BLOCK, '');
    const next = on ? splashImport() + rest : rest;
    if (next === current) return;
    const box = document.getElementById('customCSS');
    if (box instanceof HTMLTextAreaElement) {
        box.value = next;
        box.dispatchEvent(new Event('input', { bubbles: true }));   // SillyTavern's own handler applies and saves it
    }
    if (power.custom_css !== next) {
        power.custom_css = next;
        const style = document.getElementById('custom-style');
        if (style) style.textContent = next;
        save();
    }
}

function brand() {
    if (brandUndo) return;
    const undo = [];
    const swap = (node, attr, value) => {
        const old = node.getAttribute(attr);
        node.setAttribute(attr, value);
        undo.push(() => (old === null ? node.removeAttribute(attr) : node.setAttribute(attr, old)));
    };
    const add = (tag, attrs) => {
        const node = el(tag, attrs);
        document.head.append(node);
        undo.push(() => node.remove());
    };
    for (const link of document.querySelectorAll('link[rel~="icon"]')) {
        swap(link, 'href', asset('icons/icon-64.png'));
        swap(link, 'type', 'image/png');
    }
    add('link', { rel: 'icon', type: 'image/svg+xml', href: asset('icons/icon.svg') });
    for (const link of document.querySelectorAll('link[rel="apple-touch-icon"]')) swap(link, 'href', asset('icons/apple-180.png'));
    const manifest = document.querySelector('link[rel="manifest"]');
    if (manifest) swap(manifest, 'href', asset('app.webmanifest'));
    const theme = document.querySelector('meta[name="theme-color"]');
    if (theme) swap(theme, 'content', '#17181b');
    if (!document.getElementById('fishbowl-splash-css')) add('link', { id: 'fishbowl-splash-css', rel: 'stylesheet', href: asset('splash.css') });
    document.documentElement.classList.add('fb-brand');
    undo.push(() => document.documentElement.classList.remove('fb-brand'));
    brandUndo = undo;
    try { localStorage.setItem(BRAND_KEY, '1'); } catch { /* private window */ }
    syncCustomCss(true);
}

function unbrand() {
    for (const off of (brandUndo ?? []).reverse()) off();
    brandUndo = null;
    document.getElementById('fishbowl-splash-css')?.remove();
    try { localStorage.setItem(BRAND_KEY, '0'); } catch { /* private window */ }
    syncCustomCss(false);
}

function syncBrand() {
    const s = settings();
    if (s.enabled && s.brand) brand(); else unbrand();
}

// ---------------------------------------------------------------- getting unstuck
//
// SillyTavern ends every reply with calls to the server (a token count, a save) and waits for them
// with no time limit, and its Stop button cannot cancel them. A phone's connection can go quiet
// without ever reporting an error, and then the chat stays locked: the reply is all there, a stop
// button (or no button at all) sits where Send should be, and nothing can be swiped. This watches
// for that and hands the chat back.

const STREAM_SILENCE_MS = 45000;   // a reply that started arriving and then says nothing this long is dead
const STOP_GRACE_MS = 3500;        // how long SillyTavern gets to unlock by itself after Stop is pressed
const gen = { active: false, tokens: 0, lastToken: 0, endedAt: 0, rescuing: false };

/** SillyTavern hides Send for as long as it believes a reply is being written. */
function chatLocked() {
    const send = document.getElementById('send_but');
    return Boolean(send) && getComputedStyle(send).display === 'none';
}

async function unstick({ force = false } = {}) {
    if (gen.rescuing || (!force && !chatLocked())) return;
    gen.rescuing = true;
    try {
        let st = {};
        try { st = await import('/script.js'); } catch { /* fall back to what the context offers */ }
        const c = ctx();
        const call = (name, ...args) => { try { (st[name] ?? c[name])?.(...args); } catch (error) { console.warn(`[${NAME}] ${name} failed`, error); } };
        call('stopGeneration');
        await new Promise(resolve => setTimeout(resolve, 1200));
        if (chatLocked()) {
            call('setSendButtonState', false);
            call('activateSendButtons');
            call('showSwipeButtons');
        }
        gen.active = false;
        toastr.info('SillyTavern stopped answering, so the chat was unlocked. What had arrived of the reply is kept.', NAME, { timeOut: 7000 });
        setTimeout(() => call('saveChatConditional'), 1500);
    } finally {
        gen.rescuing = false;
    }
}

/**
 * SillyTavern holds every finished reply until a token count comes back from the server, only to
 * print a small number under the message. Fishbowl hides that number, so the counting is switched
 * off while Fishbowl is on: one call fewer that can hang a reply, and replies unlock sooner. It is
 * switched back on with the classic look.
 */
function quietTokenCount(on) {
    const power = ctx().powerUserSettings;
    const s = settings();
    if (!power) return;
    if (on && power.message_token_count_enabled) {
        setBox('#messageTokensEnabled', false);
        if (power.message_token_count_enabled) power.message_token_count_enabled = false;
        s.tokenCountWasOn = true;
        save();
    } else if (!on && s.tokenCountWasOn) {
        setBox('#messageTokensEnabled', true);
        if (!power.message_token_count_enabled) power.message_token_count_enabled = true;
        s.tokenCountWasOn = false;
        save();
    }
}

function watchGeneration() {
    if (!state.mounted || gen.rescuing) return;
    const now = Date.now();
    if (gen.active && gen.tokens > 0 && now - gen.lastToken > STREAM_SILENCE_MS && chatLocked()) unstick();
    else if (!gen.active && gen.endedAt && now - gen.endedAt > 12000 && now - gen.endedAt < 60000 && chatLocked()) unstick();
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
    quietTokenCount(true);

    listen(document, 'keydown', event => { if (event.key === 'Escape' && state.sheetOpen) closeSheet(); });
    listen(window, 'popstate', onBack);
    listen(document, 'click', event => {
        // Stop was pressed. If SillyTavern has not unlocked the chat shortly after, do it for it.
        if (event.target instanceof Element && event.target.closest('#mes_stop')) setTimeout(() => unstick(), STOP_GRACE_MS);
    }, true);
    const watch = setInterval(watchGeneration, 5000);
    state.cleanup.push(() => clearInterval(watch));
    listen(document, 'pointerdown', armBack, { capture: true, passive: true });
    state.cleanup.push(() => { clearTimeout(leaveTimer); leaveTimer = null; });
    listen(window, 'storage', event => { if (event.key === MUTE_KEY) { announceMute(isMuted()); syncMute(); } });
    const tick = setInterval(syncHeader, 2500);
    state.cleanup.push(() => clearInterval(tick));
}

function unmount() {
    if (!state.mounted) return;
    state.mounted = false;
    quietTokenCount(false);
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
    syncBrand();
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
    const brandBox = el('input', { type: 'checkbox', id: 'fb_brand' });
    brandBox.checked = Boolean(s.brand);
    brandBox.addEventListener('change', () => { s.brand = brandBox.checked; save(); syncBrand(); });
    host.append(el('div', { id: 'fb_settings' },
        el('div', { class: 'inline-drawer' },
            el('div', { class: 'inline-drawer-toggle inline-drawer-header' }, el('b', { text: 'Fishbowl' }), el('div', { class: 'inline-drawer-icon fa-solid fa-circle-chevron-down down' })),
            el('div', { class: 'inline-drawer-content' },
                el('label', { class: 'checkbox_label' }, enabled, el('span', { text: 'Use the Fishbowl interface' })),
                el('label', { class: 'checkbox_label', title: 'Softens and darkens the picture behind the chat so the text is easy to read.' }, dim, el('span', { text: 'Soften the background behind the chat' })),
                el('label', { class: 'checkbox_label', title: 'Swaps the tab icon, the home-screen icon and the loading screen for Fishbowl\'s own. The loading screen is kept as one line at the top of SillyTavern\'s Custom CSS, so it shows from the moment settings load.' }, brandBox, el('span', { text: 'Use the Fishbowl icon and loading screen' })),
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
    on(E.GENERATION_STARTED, (type, _options, dryRun) => {
        if (dryRun || type === 'quiet') return;
        Object.assign(gen, { active: true, tokens: 0, lastToken: 0, endedAt: 0 });
    });
    on(E.STREAM_TOKEN_RECEIVED, () => { gen.tokens++; gen.lastToken = Date.now(); });
    const ended = () => { if (gen.active) { gen.active = false; gen.endedAt = Date.now(); } };
    on(E.GENERATION_ENDED, ended);
    on(E.GENERATION_STOPPED, ended);

    buildSettings();
    // Tell any voice add-on where the switch stands, whichever of us loaded first.
    announceMute(isMuted());
    if (settings().enabled) {
        mount();
        if (isMuted()) hushBuiltIn(true);
    }
    syncBrand();
    console.log(`[${NAME}] ready`);
}

// Kept for a hot reload during development: take the old copy down before the new one goes up.
globalThis.fishbowl?.unmount?.();
globalThis.fishbowl?.unbrand?.();
globalThis.fishbowl = { mount, unmount, setEnabled, setMuted, isMuted, brand, unbrand, unstick, chatLocked };

start();
