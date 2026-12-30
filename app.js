/* Josh's Wishlist: the data layer, shared pieces, and the visitor pages.
   admin.js loads after this file on admin pages and adds the admin screens. */
(() => {
    'use strict';

    // Config
    const BIN_URL = 'https://api.jsonbin.io/v3/b/68bd0199ae596e708fe558a8';
    const KEY = '$2a$10$qCWunkuQ.RvrVSMrdAzXA.h.BWSmvB6NkAIaEXVd5rUQ7E4RzwCyq';
    // Store prices found by the price checker, in a document of their own. Empty turns the feature off.
    const PRICES_URL = 'https://api.jsonbin.io/v3/b/6b34519627a63f3294e1e7ff';
    const PRICE_MAX_AGE = 48 * 3600e3;
    // The site root, worked out from where this script lives, so links work on localhost and on GitHub Pages
    const ROOT = (() => { try { return new URL('.', document.currentScript.src).href; } catch { return `${location.origin}/`; } })();
    const PAGE = document.body.dataset.page || 'home';
    const PBKDF2_ITERATIONS = 100000;
    const SAVE_FAIL = "Couldn't save. Check your connection and try again.";
    const DEFAULT_COLOR = '#f97316';
    const LETTERS = ['S', 'A', 'B', 'C'];
    const TIER_NAMES = { S: 'Dream gift', A: 'Really want', B: 'Would like', C: 'Nice to have' };
    const BANDS = [
        { id: '', label: 'Any price', min: 0, max: Infinity },
        { id: 'u20', label: 'Under $20', words: 'Under $20', min: 0, max: 20, flavor: 'A few coins' },
        { id: '20-50', label: '$20–50', words: '$20 to $50', min: 20, max: 50, flavor: 'A modest purse' },
        { id: '50-100', label: '$50–100', words: '$50 to $100', min: 50, max: 100, flavor: 'A heavy sack of gold' },
        { id: '100', label: '$100+', words: '$100 or more', min: 100, max: Infinity, flavor: "A dragon's hoard" }
    ];
    const NO_AREA = '_none';
    const WORLD_COLORS = ['#7CFF9B', '#FFD23F', '#FF7F7F', '#4FD8FF', '#B79CFF', '#FFBF7F', '#7FE3D0'];

    // State
    let record = {}, items = [], projects = [];
    let live = [], ranks = new Map(); // live = gifts visitors can see, best first; ranks: id -> { rank, tier }
    let offline = false;
    let prices = new Map(); // id -> { price, sale, ref, isList, at }, only for gifts with a recent store price
    const ui = { how: false, quiz: { step: 0, page: 0 } };

    // Utils
    const $ = id => document.getElementById(id);
    const app = $('app');
    const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
    // Only http(s) and relative links, so a stray "javascript:" URL can't run
    const safeUrl = v => {
        const u = String(v ?? '').trim();
        try { return u && /^https?:$/.test(new URL(u, 'https://base.invalid/').protocol) ? u : ''; } catch { return ''; }
    };
    const hostOf = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };
    const slug = v => String(v ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
        .replace(/[^a-z0-9]+/g, '-').slice(0, 60).replace(/^-+|-+$/g, '') || 'item';
    const SAFE_ID = /^[A-Za-z0-9_-]+$/;
    const uniqueId = (base, taken) => {
        let id = base, n = 2;
        while (taken.has(id)) id = `${base}-${n++}`;
        taken.add(id);
        return id;
    };
    const cleanId = (v, fallback, taken) =>
        uniqueId(v != null && SAFE_ID.test(String(v)) ? String(v) : slug(v != null && v !== '' ? v : fallback), taken);
    const toPrice = v => {
        const n = typeof v === 'number' ? v : parseFloat(String(v ?? '').replace(/[^0-9.]/g, ''));
        return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
    };
    const toColor = v => {
        const c = String(v ?? '').trim();
        if (/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(c)) return c.slice(0, 7);
        if (/^#[0-9a-f]{3}$/i.test(c)) return '#' + [...c.slice(1)].map(x => x + x).join('');
        return DEFAULT_COLOR;
    };
    const money = n => (n ? `$${n % 1 ? n.toFixed(2) : n}` : 'Price?');
    const store = {
        get: (k, fallback) => { try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
        set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
        del: k => { try { localStorage.removeItem(k); } catch {} }
    };
    const session = {
        get: k => { try { return sessionStorage.getItem(k); } catch { return null; } },
        set: (k, v) => { try { sessionStorage.setItem(k, v); } catch {} }
    };

    const toast = msg => {
        const stack = $('toast-stack');
        if (!stack) return;
        const el = document.createElement('div');
        el.className = 'toast';
        el.textContent = msg;
        stack.appendChild(el);
        // Re-open as a popover so toasts land in the top layer, above an open gift sheet
        try { if (stack.matches(':popover-open')) stack.hidePopover(); stack.showPopover(); } catch {}
        setTimeout(() => {
            el.remove();
            if (!stack.children.length) try { stack.hidePopover(); } catch {}
        }, 3200);
    };

    // Original 8-bit bleeps, made in the browser (no sound files)
    let audio;
    const TUNES = {
        open: [[660, 0, 0.06], [990, 0.06, 0.08]],
        pick: [[523, 0, 0.05], [784, 0.05, 0.06]],
        buy: [[523, 0, 0.08], [659, 0.08, 0.08], [784, 0.16, 0.08], [1047, 0.24, 0.18]],
        unlock: [[392, 0, 0.1], [523, 0.1, 0.1], [659, 0.2, 0.1], [784, 0.3, 0.22]]
    };
    const sfx = name => {
        try {
            audio ||= new (window.AudioContext || window.webkitAudioContext)();
            const t0 = audio.currentTime + 0.01;
            (TUNES[name] || []).forEach(([freq, start, dur]) => {
                const osc = audio.createOscillator(), gain = audio.createGain();
                osc.type = 'square';
                osc.frequency.value = freq;
                gain.gain.setValueAtTime(0.035, t0 + start);
                gain.gain.exponentialRampToValueAtTime(0.0001, t0 + start + dur);
                osc.connect(gain).connect(audio.destination);
                osc.start(t0 + start);
                osc.stop(t0 + start + dur + 0.02);
            });
        } catch {}
    };

    // Ranks: every ranked gift has a `pos`. Visitors see the ones that aren't bought or out of stock,
    // numbered 1..n, and the letters split that list into four equal quarters (extras go to the top letters).
    const isRanked = i => i.pos != null;
    const isLive = i => isRanked(i) && !i.purchased && !i.outOfStock;
    const byPos = (a, b) => a.pos - b.pos;
    const tierSizes = n => [0, 1, 2, 3].map(k => Math.floor(n / 4) + (k < n % 4 ? 1 : 0));
    const tierRanges = n => {
        let from = 1;
        return tierSizes(n).map((size, k) => {
            const t = { l: LETTERS[k], name: TIER_NAMES[LETTERS[k]], from, to: from + size - 1 };
            from += size;
            return t;
        });
    };
    const tierFor = (rank, n) => (tierRanges(n).find(t => rank <= t.to) || { l: 'C' }).l;
    const liveOf = list => list.filter(isLive).sort(byPos);

    const flag = (o, k, on) => { if (on) o[k] = true; else delete o[k]; };

    // Self-heal whatever is in the bin: unsafe or duplicate ids, string prices, items pointing at
    // projects that no longer exist, gaps in the rank order. Unknown fields are kept as they are.
    // Flags are only stored when true, to keep the bin small (JSONBin's free plan caps it at 100 KB).
    const normalize = raw => {
        const rec = raw && typeof raw === 'object' && !Array.isArray(raw) ? { ...raw } : {};
        const projIds = new Set(), renamed = new Map();
        const projs = (Array.isArray(rec.projects) ? rec.projects : []).filter(p => p && typeof p === 'object').map(p => {
            const name = String(p.name || p.id || 'Untitled area').trim();
            const id = cleanId(p.id, name, projIds);
            if (p.id != null && !renamed.has(String(p.id))) renamed.set(String(p.id), id);
            return { ...p, id, name, description: String(p.description ?? ''), icon: String(p.icon || '📦'), color: toColor(p.color) };
        });
        const itemIds = new Set();
        const its = (Array.isArray(rec.items) ? rec.items : []).filter(i => i && typeof i === 'object').map(i => {
            const title = String(i.title || i.name || 'Untitled').trim();
            const legacy = String(i.rank ?? '').trim().toUpperCase();
            const ref = String(i.project ?? '').trim();
            const out = {
                ...i,
                id: cleanId(i.id, title, itemIds),
                title,
                price: toPrice(i.price),
                rank: LETTERS.includes(legacy) ? legacy : 'A',
                project: ref ? renamed.get(ref) || (SAFE_ID.test(ref) ? ref : slug(ref)) : '',
                vendor: String(i.vendor ?? '').trim(),
                image: String(i.image ?? '').trim(),
                url: String(i.url || i.links?.[0]?.url || '').trim(),
                why: String(i.why ?? '').trim(),
                notes: String(i.notes ?? '').trim()
            };
            const pos = Number(i.pos);
            if (i.pos != null && Number.isFinite(pos) && pos > 0) out.pos = pos; else delete out.pos;
            flag(out, 'purchased', i.purchased === true || i.purchased === 'true');
            flag(out, 'outOfStock', i.outOfStock === true);
            if (i.kind !== 'useful' && i.kind !== 'fun') delete out.kind;
            if (!out.purchased) { delete out.purchasedAt; delete out.boughtRank; delete out.boughtTier; }
            return out;
        });
        its.forEach(i => {
            if (!i.project || projIds.has(i.project)) return;
            projIds.add(i.project);
            projs.push({
                id: i.project, name: i.project.replace(/-/g, ' ').replace(/\b\w/g, l => l.toUpperCase()),
                description: '', icon: '📦', color: DEFAULT_COLOR
            });
        });

        const at = new Map(its.map((it, k) => [it, k]));
        if (!its.some(isRanked)) {
            // First run after the redesign: seed the order from the old letter tiers, cheapest first in each
            [...its].sort((a, b) => LETTERS.indexOf(a.rank) - LETTERS.indexOf(b.rank) || a.price - b.price || at.get(a) - at.get(b))
                .forEach((it, k) => { it.pos = k + 1; });
        } else {
            its.filter(isRanked).sort((a, b) => a.pos - b.pos || at.get(a) - at.get(b)).forEach((it, k) => { it.pos = k + 1; });
        }
        // Keep the old letter field in step, so an older copy of the site still shows sensible tiers
        const visible = liveOf(its);
        visible.forEach((it, k) => { it.rank = tierFor(k + 1, visible.length); });
        return { ...rec, items: its, projects: projs };
    };

    // Data
    const fetchRecord = async () => {
        const res = await fetch(`${BIN_URL}/latest`, { headers: { 'X-Access-Key': KEY }, cache: 'no-store' });
        if (!res.ok) throw new Error(`Load failed (${res.status})`);
        return normalize((await res.json()).record);
    };

    const putRecord = async rec => {
        const res = await fetch(BIN_URL, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'X-Access-Key': KEY },
            body: JSON.stringify(rec)
        });
        if (!res.ok) throw new Error(`Save failed (${res.status})`);
    };

    const apply = rec => {
        record = rec;
        items = rec.items;
        projects = rec.projects;
        live = liveOf(items);
        ranks = new Map(live.map((it, k) => [it.id, { rank: k + 1, tier: tierFor(k + 1, live.length) }]));
        store.set('wishlist-cache', { items, projects });
    };

    const load = async () => {
        store.del('wishlist-secret'); // older versions cached the admin password here in plain text
        try {
            apply(await fetchRecord());
            offline = false;
        } catch {
            const cached = store.get('wishlist-cache', null) || { items: store.get('wishlist-items', []), projects: store.get('wishlist-projects', []) };
            apply(normalize(cached));
            offline = true;
            toast(items.length ? "Can't reach the wishlist server. Showing the last copy this phone saw." : "Couldn't load the wishlist. Try refreshing.");
        }
    };

    // Short fingerprint of a link, so a price found at an old link is dropped when the link changes
    const linkKey = s => {
        let h = 0x811c9dc5;
        for (let k = 0; k < s.length; k++) h = Math.imul(h ^ s.charCodeAt(k), 0x01000193);
        return (h >>> 0).toString(36);
    };

    // Store prices are kept beside the gifts, never copied into them, so a save can't write a sale price into the list.
    // Anything missing, old or odd is skipped and the gift shows its normal price.
    const applyPrices = raw => {
        prices = new Map();
        const all = raw && typeof raw.prices === 'object' && raw.prices ? raw.prices : {};
        items.forEach(it => {
            const p = Object.hasOwn(all, it.id) ? all[it.id] : null;
            if (typeof p?.p !== 'number' || p.k !== linkKey(it.url)) return;
            const price = toPrice(p.p), ref = toPrice(p.w), at = Number(p.t) * 60000, age = Date.now() - at;
            if (!price || !(age < PRICE_MAX_AGE && age > -3600e3)) return;
            prices.set(it.id, { price, at, sale: p.s === 1, ref: ref > price ? ref : 0, isList: p.l === 1 });
        });
    };
    const fetchPrices = async () => {
        if (!PRICES_URL || PAGE.startsWith('admin')) return null;
        try {
            const saved = JSON.parse(session.get('wl-prices') || 'null');
            if (saved && Date.now() - saved.got < 30 * 60000) return saved.data;
        } catch {}
        try {
            const res = await fetch(`${PRICES_URL}/latest`, { headers: { 'X-Access-Key': KEY }, cache: 'no-store', signal: AbortSignal.timeout(4000) });
            if (!res.ok) return null;
            const data = (await res.json()).record;
            session.set('wl-prices', JSON.stringify({ got: Date.now(), data }));
            return data;
        } catch { return null; }
    };
    const costOf = it => prices.get(it.id)?.price ?? it.price;
    const onSale = it => prices.get(it.id)?.sale === true;
    const percentOff = it => { const p = prices.get(it.id); return p?.sale && p.ref ? Math.min(99, Math.round((1 - p.price / p.ref) * 100)) : 0; };
    const savedOn = it => { const p = prices.get(it.id); return p?.sale && p.ref ? Math.round((p.ref - p.price) * 100) / 100 : 0; };
    const byDiscount = (a, b) => percentOff(b) - percentOff(a) || a.pos - b.pos;

    // Every write re-reads the latest copy, applies one change, and writes it back, so a tab that has been
    // open for a week can't roll back other people's purchases. Writes run one at a time.
    // fn edits the fresh record in place; returning false means "nothing to write".
    let queue = Promise.resolve();
    const mutate = fn => {
        const run = queue.then(async () => {
            const fresh = await fetchRecord();
            const changed = fn(fresh) !== false;
            const next = normalize(fresh);
            if (changed) await putRecord(next);
            apply(next);
            return changed;
        });
        queue = run.catch(() => {});
        return run;
    };

    // Admin password: stored as a salted PBKDF2 hash, never in plain text
    const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
    const hashPass = async (pass, salt, iterations = PBKDF2_ITERATIONS) => {
        const enc = new TextEncoder();
        const key = await crypto.subtle.importKey('raw', enc.encode(pass), 'PBKDF2', false, ['deriveBits']);
        return b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations }, key, 256));
    };
    const makeAuth = async pass => {
        const salt = b64(crypto.getRandomValues(new Uint8Array(16)));
        return { salt, iterations: PBKDF2_ITERATIONS, hash: await hashPass(pass, salt) };
    };
    const setAuth = auth => rec => { rec.auth = auth; delete rec.secret; delete rec.adminSecret; };
    // A plain-text `secret` in the bin still works (and doubles as a reset: type a new one in on jsonbin.io).
    // It is swapped for a hash as soon as it's used to log in.
    const checkPass = async pass => {
        const legacy = record.secret ?? record.adminSecret;
        if (legacy != null && String(legacy) !== '') {
            if (pass !== String(legacy).trim()) return false;
            mutate(setAuth(await makeAuth(pass))).catch(() => {});
            return true;
        }
        const { auth } = record;
        if (!auth?.salt || !auth?.hash) throw new Error('No password to check against');
        return await hashPass(pass, auth.salt, auth.iterations) === auth.hash;
    };

    // URLs: each view has its own path; filters and the open gift live in the query string
    const params = () => new URLSearchParams(location.search);
    const link = (path, query = {}) => {
        const u = new URL(path, ROOT);
        Object.entries(query).forEach(([k, v]) => { if (v != null && v !== '') u.searchParams.set(k, v); });
        return u.pathname + u.search;
    };
    const setParams = (updates, push = false, state = null) => {
        try {
            const p = params();
            Object.entries(updates).forEach(([k, v]) => (v == null || v === '' ? p.delete(k) : p.set(k, v)));
            const qs = p.toString();
            history[push ? 'pushState' : 'replaceState'](push ? state : history.state, '', location.pathname + (qs ? `?${qs}` : ''));
        } catch {} // some browsers refuse history updates on file:// pages
    };

    // Shared pieces
    const PH = '<span class="ph" aria-hidden="true">?</span>';
    const photo = it => {
        const u = safeUrl(it.image);
        return u ? `<img src="${esc(u)}" alt="" loading="lazy" data-fallback>` : PH;
    };
    const badge = tier => `<span class="badge t-${tier}">${tier}</span>`;
    const projectOf = it => projects.find(p => p.id === it.project);
    const areaKey = it => it.project || NO_AREA;
    const areaName = id => (id === NO_AREA ? 'Other gifts' : projects.find(p => p.id === id)?.name || id);
    const bandOf = id => BANDS.find(b => b.id === (id || '')) || BANDS[0];
    const inBand = (it, band) => costOf(it) >= band.min && costOf(it) < band.max;
    // The sale bar: full width is the usual price, and the pink piece broken off the end is the saving, to scale.
    // size is '' (thin), 'is-mid' or 'is-big'; label is ready-made HTML that sits on the unbroken part.
    // saved is the amount written on the pink piece: in full, shortened, or not at all, whichever fits.
    const saleBar = (off, { size = '', color = '', label = '', saved = 0 } = {}) => (off
        ? `<span class="sale-bar ${size}" style="--off:${off}%${color ? `;--bar:${color}` : ''}"><span class="sale-pay">${label}</span><span class="sale-cut" aria-hidden="true">${saved ? `<span class="sale-fit"><span>−${money(saved)}</span></span><span class="sale-fit is-full"><span>SAVE ${money(saved)}</span></span>` : ''}</span></span>` : '');
    // Past this discount the unbroken part is too short to hold a price
    const LABEL_MAX_OFF = 60;
    const usualPrice = p => `${p.isList ? 'list price' : 'usually'} ${money(p.ref)}`;
    const offText = it => (percentOff(it) ? `${percentOff(it)}% off` : 'On sale');
    const priceTag = it => {
        const p = prices.get(it.id);
        return `<span class="row-price">${money(costOf(it))}${p?.sale && p.ref ? ` <span class="row-usual">${usualPrice(p)}</span>` : ''}</span>`;
    };

    const topbar = ({ title, cls = '', sub = '', back = true, extra = '' }) => `<header class="topbar">
            ${back ? `<a class="back" href="${link('')}">◀ CHANGE VIEW</a>` : ''}
            <div class="admin-head">
                <h1 class="view-title ${cls}">${title}</h1>
                ${sub ? `<p class="view-sub">${sub}</p>` : ''}
            </div>
            ${extra}
        </header>`;

    const priceChips = current => `<div class="chips" role="group" aria-label="Price range">${BANDS.map(b =>
        `<button class="chip" type="button" data-action="price" data-band="${b.id}" aria-pressed="${b.id === current}">${b.label}</button>`).join('')}</div>`;

    // Areas that have gifts right now, biggest first
    const areaCounts = (list = live) => {
        const counts = new Map();
        list.forEach(i => counts.set(areaKey(i), (counts.get(areaKey(i)) || 0) + 1));
        return [...counts].sort((a, b) => b[1] - a[1] || areaName(a[0]).localeCompare(areaName(b[0])));
    };
    const areaSelect = current => `<div class="field-row">
            <label class="field-label" for="area">AREA</label>
            <select id="area" class="select" data-change="area">
                <option value="">All areas</option>
                ${areaCounts().map(([id, n]) => `<option value="${esc(id)}"${id === current ? ' selected' : ''}>${esc(areaName(id))} (${n})</option>`).join('')}
            </select>
        </div>`;

    const giftRow = it => {
        const r = ranks.get(it.id);
        const sale = onSale(it);
        return `<button class="row${sale ? ' is-sale' : ''}" type="button" data-action="open" data-id="${esc(it.id)}">
                <span class="row-media">${photo(it)}</span>
                <span class="row-body">
                    <span class="row-meta"><span class="rank">#${r.rank}</span>${badge(r.tier)}<span class="tname">${TIER_NAMES[r.tier]}</span>${sale ? `<strong class="row-off">${offText(it)}</strong>` : ''}</span>
                    <span class="row-title clamp2">${esc(it.title)}</span>
                    ${it.why ? `<span class="row-why clamp2">${esc(it.why)}</span>` : ''}
                    ${priceTag(it)}
                </span>
                ${saleBar(percentOff(it))}
            </button>`;
    };

    const emptyBox = msg => `<div class="empty"><div class="empty-title">NO GIFTS HERE</div><p>${msg}</p></div>`;
    const listFoot = text => `<div class="list-foot">${text ? `<p>${text}</p>` : ''}
            <a class="link-strong" href="${link('bought/')}">See what's been bought</a></div>`;
    const giftsWord = n => `${n} gift${n === 1 ? '' : 's'}`;

    // Pages
    const pages = {};
    const layouts = { home: 'is-narrow', quiz: 'is-narrow', bought: 'is-narrow', top: 'is-wide', deals: 'is-wide', hobbies: 'is-wide', value: 'is-wide' };

    const PATHS = [
        { to: 'top/', label: 'Order by most wanted', hint: 'Every gift, from #1 on down', bg: '#2A1E2E',
            icon: '<path fill="#FF7F7F" d="M4 0h1v2h-1zM3 2h3v1h-3zM0 3h9v1h-9zM1 4h7v1h-7zM2 5h5v1h-5zM2 6h2v1h-2zM5 6h2v1h-2zM1 7h2v1h-2zM6 7h2v1h-2zM1 8h1v1h-1zM7 8h1v1h-1z"/>' },
        { to: 'hobbies/', label: 'Order by area of interest', hint: 'Garden, D&amp;D, the Japan trip and more', bg: '#14283A',
            icon: '<path fill="#4FD8FF" d="M2 0h5v1h-5zM1 1h7v1h-7zM0 2h3v2h-3zM6 2h3v2h-3zM1 4h7v1h-7zM2 5h5v1h-5zM3 6h3v1h-3zM4 7h1v2h-1z"/>' },
        { to: 'value/', label: 'Best bang for the buck', hint: "Things I really want that don't cost much", bg: '#2E2814',
            icon: '<path fill="#FFD23F" d="M2 0h5v1h-5zM1 1h7v1h-7zM0 2h9v5h-9zM1 7h7v1h-7zM2 8h5v1h-5z"/><path fill="#2E2814" d="M4 2h1v5h-1z"/>' },
        { to: 'quiz/', label: 'Help me choose with a quiz', hint: '3 quick questions, 3 gift ideas', bg: '#14301E',
            icon: '<path fill="#7CFF9B" d="M2 0h5v1h-5zM1 1h2v1h-2zM6 1h2v1h-2zM5 2h2v1h-2zM4 3h2v1h-2zM3 4h2v2h-2zM3 7h2v2h-2z"/>' }
    ];

    // The sale path only shows up when something is on sale
    const salePath = () => {
        const deals = live.filter(onSale).sort(byDiscount), best = deals[0];
        if (!best) return '';
        const off = percentOff(best);
        return `<a class="path path-sale" href="${link('deals/')}">
                    <span class="path-text"><span class="path-label">${giftsWord(deals.length)} cost${deals.length === 1 ? 's' : ''} less today</span>
                        <span class="path-hint clamp2">${off ? `Biggest drop, ${off}% off: ${esc(best.title)}` : esc(best.title)}</span></span>
                    ${saleBar(off, { size: 'is-mid', label: off <= LABEL_MAX_OFF ? money(costOf(best)) : '', saved: savedOn(best) })}
                </a>`;
    };

    pages.home = () => `<div class="home">
            <div class="title-block">
                <div class="tier-dots" aria-hidden="true">${LETTERS.map(l => `<span class="t-${l}"></span>`).join('')}</div>
                <div class="kicker" aria-hidden="true">JOSH'S</div>
                <h1 class="wordmark"><span class="sr-only">Josh's </span>WISH<br>LIST</h1>
                <div class="coin-count">${live.length} GIFT${live.length === 1 ? '' : 'S'} LEFT</div>
            </div>
            <div class="question">
                <div class="question-kicker">▶ CHOOSE YOUR PATH</div>
                <h2>How do you want to browse my wishlist?</h2>
            </div>
            <nav class="paths" aria-label="Ways to browse">
                ${salePath()}
                ${PATHS.map(p => `<a class="path" href="${link(p.to)}">
                    <span class="path-icon" style="background:${p.bg}"><svg viewBox="0 0 9 9" shape-rendering="crispEdges" aria-hidden="true">${p.icon}</svg></span>
                    <span class="path-text"><span class="path-label">${p.label}</span><span class="path-hint">${p.hint}</span></span>
                    <span class="path-cur" aria-hidden="true">▶</span>
                </a>`).join('')}
            </nav>
            <div class="home-foot">
                <a class="bought-link" href="${link('bought/')}"><strong>See what's already been bought</strong><span>Bought gifts are hidden from the lists</span></a>
                <div class="copyright">© ${new Date().getFullYear()} · PRESS ANY PATH</div>
            </div>
        </div>`;

    pages.top = () => {
        const p = params(), band = bandOf(p.get('price')), area = p.get('area') || '';
        const shown = live.filter(i => inBand(i, band) && (!area || areaKey(i) === area));
        const groups = tierRanges(live.length)
            .map(t => ({ ...t, list: shown.filter(i => ranks.get(i.id).tier === t.l) }))
            .filter(g => g.list.length);
        return `${topbar({
                title: 'HIGH SCORES',
                sub: 'Order by most wanted. #1 is the gift I want most.',
                extra: `<div class="filters">${priceChips(band.id)}${areaSelect(area)}</div>`
            })}
            ${groups.map(g => `<section class="tier-group" aria-labelledby="tier-${g.l}">
                <div class="tier-head">
                    <div class="tier-block t-${g.l}" aria-hidden="true">${g.l}</div>
                    <div><h2 id="tier-${g.l}">${g.l} · ${g.name}</h2><span class="tier-range">RANKS #${g.from}–${g.to}</span>${g.list.some(onSale) ? `<span class="tier-sale">${g.list.filter(onSale).length} on sale</span>` : ''}</div>
                </div>
                <div class="rows">${g.list.map(giftRow).join('')}</div>
            </section>`).join('')}
            ${shown.length ? '' : emptyBox('Nothing matches that price and area. Try another price or "All areas".')}
            ${listFoot(`Showing ${giftsWord(shown.length)}. Bought gifts are hidden automatically.`)}`;
    };

    const SORTS = [
        { id: '', label: 'Biggest % off', by: byDiscount },
        { id: 'saved', label: 'Most dollars off', by: (a, b) => savedOn(b) - savedOn(a) || a.pos - b.pos },
        { id: 'wanted', label: 'Most wanted', by: byPos }
    ];

    pages.deals = () => {
        const sort = SORTS.find(s => s.id === (params().get('sort') || '')) || SORTS[0];
        const deals = live.filter(onSale).sort(sort.by);
        const row = (it, k) => {
            const p = prices.get(it.id), off = percentOff(it), r = ranks.get(it.id);
            const inBar = off > 0 && off <= LABEL_MAX_OFF;
            const usual = usualPrice(p);
            return `<button class="row is-sale deal${k ? '' : ' is-first'}" type="button" data-action="open" data-id="${esc(it.id)}">
                    <span class="row-media">${photo(it)}</span>
                    <span class="row-body">
                        <span class="row-meta"><span class="deal-off">${off ? `${off}%<small> OFF</small>` : 'SALE'}</span><span class="deal-rank"><span class="rank">#${r.rank}</span>${badge(r.tier)}</span></span>
                        <span class="row-title clamp2">${esc(it.title)}</span>
                        ${inBar ? '' : `<span class="row-price">Now ${money(p.price)}</span>`}
                        ${p.ref ? `<span class="deal-save">${usual[0].toUpperCase()}${usual.slice(1)}. <strong>You save ${money(savedOn(it))}.</strong></span>` : ''}
                    </span>
                    ${saleBar(off, { size: k ? 'is-mid' : 'is-big', label: inBar ? `<span class="sr-only">Now </span>${money(p.price)}` : '', saved: savedOn(it) })}
                </button>`;
        };
        return `${topbar({
                title: 'ON SALE',
                cls: 'is-pink',
                sub: 'The whole bar is the usual price. The pink piece that broke off is what you save.',
                extra: deals.length > 1 ? `<div class="chips" role="group" aria-label="Sort by">${SORTS.map(s =>
                    `<button class="chip" type="button" data-action="sort" data-sort="${s.id}" aria-pressed="${s === sort}">${s.label}</button>`).join('')}</div>` : ''
            })}
            <div class="rows deals">${deals.map(row).join('')}</div>
            ${deals.length ? '' : emptyBox('Nothing is on sale right now. Prices are checked about once a day.')}
            ${listFoot("Prices are checked about once a day. A sale can end any time, so look at the store's price before you buy.")}`;
    };

    const worldList = () => areaCounts().map(([id, count], k) => {
        const proj = projects.find(p => p.id === id);
        return { id, count, n: k + 1, c: WORLD_COLORS[k % WORLD_COLORS.length], name: areaName(id), d: proj?.description || '', deals: live.filter(i => areaKey(i) === id && onSale(i)).sort(byDiscount) };
    });

    const worldSale = w => {
        const n = w.deals.length, off = n ? percentOff(w.deals[0]) : 0;
        return n ? `<strong class="world-sale">${n} on sale${off ? `, ${n > 1 ? 'up to ' : ''}${off}% off` : ''}</strong>` : '';
    };

    pages.hobbies = () => {
        const p = params(), worlds = worldList(), best = w => (w.deals.length ? percentOff(w.deals[0]) : 0);
        const cur = worlds.find(w => w.id === p.get('world'));
        if (!cur) {
            return `${topbar({ title: 'WORLD SELECT', sub: `Order by area of interest. Each world is one of my hobbies or projects. Pick one to see its gifts.${worlds.some(best) ? ' A broken bar means something in there is on sale.' : ''}` })}
                <div class="worlds">${worlds.map(w => `<button class="world" type="button" data-action="world" data-world="${esc(w.id)}">
                        <span class="world-band" aria-hidden="true">${saleBar(best(w), { color: w.c }) || `<span class="world-solid" style="background:${w.c}"></span>`}</span>
                        <span class="world-num" style="color:${w.c}">WORLD ${w.n}</span>
                        <span class="world-name">${esc(w.name)}</span>
                        <span class="world-count">${giftsWord(w.count)}</span>
                        ${worldSale(w)}
                    </button>`).join('')}</div>
                ${worlds.length ? '' : emptyBox('The list is empty right now.')}
                ${listFoot('Bought gifts are hidden automatically.')}`;
        }
        const band = bandOf(p.get('price'));
        const shown = live.filter(i => areaKey(i) === cur.id && inBand(i, band));
        return `<header class="topbar">
                <button class="back" type="button" data-action="worlds">◀ ALL WORLDS</button>
                <div class="world-head">
                    <span class="world-kicker" style="color:${cur.c}">WORLD ${cur.n}</span>
                    <h1>${esc(cur.name)}</h1>
                    ${cur.d ? `<p class="view-sub">${esc(cur.d)}</p>` : ''}
                </div>
                ${priceChips(band.id)}
            </header>
            <div class="rows" style="padding-top:16px">${shown.map(giftRow).join('')}</div>
            ${shown.length ? '' : emptyBox('Nothing in this world at that price. Try another price.')}
            ${listFoot('Sorted by how much I want each one.')}`;
    };

    // Power: how much I want it (squared, so wants count extra) divided by the price
    const power = (it, cost = costOf(it)) => {
        const want = live.length + 1 - ranks.get(it.id).rank;
        return cost > 0 ? (want * want) / cost : 0;
    };

    pages.value = () => {
        const p = params(), band = bandOf(p.get('price')), area = p.get('area') || '';
        const priced = live.filter(i => costOf(i) > 0);
        const max = Math.max(1e-9, ...priced.map(i => power(i)));
        const score = (it, cost) => Math.max(1, Math.round((99 * power(it, cost)) / max));
        const shown = priced.filter(i => inBand(i, band) && (!area || areaKey(i) === area)).sort((a, b) => power(b) - power(a));
        const row = it => {
            const r = ranks.get(it.id);
            const pw = score(it), off = percentOff(it);
            // What the gift would score at its usual price; the rest of its power comes from the sale
            const usual = off ? score(it, prices.get(it.id).ref) : pw;
            const lit = Math.max(1, Math.ceil(pw / 10)), own = Math.max(1, Math.ceil(usual / 10));
            const level = lit >= 7 ? 'is-hi' : lit >= 4 ? 'is-mid' : 'is-lo';
            return `<button class="row prow" type="button" data-action="open" data-id="${esc(it.id)}">
                    <span class="power"><span class="power-label">POWER ${pw}</span>
                        <span class="power-bar ${level}" aria-hidden="true">${Array.from({ length: 10 }, (_, k) => `<span${k < own ? ' class="on"' : k < lit ? ' class="boost"' : ''}></span>`).join('')}</span></span>
                    ${pw > usual ? `<strong class="power-sale">+${pw - usual} power from the ${off}% off sale</strong>` : onSale(it) ? `<strong class="power-sale">${offText(it)}</strong>` : ''}
                    <span class="prow-main">
                        <span class="row-media">${photo(it)}</span>
                        <span class="row-body">
                            <span class="prow-price">${priceTag(it)}</span>
                            <span class="row-title clamp2">${esc(it.title)}</span>
                            ${it.why ? `<span class="row-why clamp2">${esc(it.why)}</span>` : ''}
                            <span class="prow-rank">My <span class="rank">#${r.rank}</span>${badge(r.tier)}</span>
                        </span>
                    </span>
                </button>`;
        };
        return `${topbar({
                title: 'POWER-UPS',
                cls: 'is-gold',
                sub: `Best bang for the buck. Gifts I really want that don't cost much float to the top.${shown.some(percentOff) ? " Pink is extra power a gift has only while it's on sale." : ''}`,
                extra: `<button class="how-btn" type="button" data-action="how" aria-expanded="${ui.how}">${ui.how ? 'Hide how it works' : 'How is this scored?'}</button>
                    ${ui.how ? `<div class="how-box">Every gift earns power from how high it is on my most-wanted list (higher ranks earn a lot more), divided by its price. So a cheap gift near the top beats a pricey gift that's only a little higher.</div>` : ''}
                    <div class="filters">${priceChips(band.id)}${areaSelect(area)}</div>`
            })}
            <div class="rows" style="padding-top:18px">${shown.map(row).join('')}</div>
            ${shown.length ? '' : emptyBox('Nothing at that price. Try another one.')}
            ${listFoot(`Showing ${giftsWord(shown.length)}. Bought gifts are hidden automatically.`)}`;
    };

    // Quiz
    const LAND_FLAVOR = {
        garden: 'The orchard lands', 'home-improvement': 'The old keep', dnd: 'The dungeon', 'japan-trip': 'Over the sea',
        gaming: 'The arcade', tinkering: "The wizard's lab", laptop: 'The study', 'smart-home': 'The clockwork tower',
        'car-stuff': 'The stables', '3d-printing': 'The forge', 'arcade-cabinet-build': 'The workshop',
        'work-life-improvements': 'The guild hall', 'soda-making': 'The alchemy lab', 'game-dev': 'The scribe tower',
        security: 'The castle walls', woodworking: 'The lumber camp', [NO_AREA]: 'The market'
    };
    const KINDS = [
        { id: 'useful', label: 'Something useful', flavor: 'A trusty tool' },
        { id: 'fun', label: 'Something fun', flavor: 'A shiny trinket' },
        { id: 'either', label: 'Either is fine', flavor: 'Any loot will do' }
    ];
    const STORY = [
        'A new quest appears on the board. Reward: one very happy Josh.',
        'You open your coin pouch and count your gold...',
        'An old map unrolls across the tavern table...',
        'The shopkeeper leans over the counter and whispers...',
        'The chest creaks open. Treasure!'
    ];
    const QUIZ_BANDS = BANDS.filter(b => b.id);

    const quizResults = q => {
        const band = bandOf(q.budget);
        const inBudget = live.filter(i => inBand(i, band));
        const byLand = i => q.land === 'any' || areaKey(i) === q.land;
        // Gifts without a useful/fun tag count as both
        const byKind = i => q.kind === 'either' || !i.kind || i.kind === q.kind;
        let found = inBudget.filter(i => byLand(i) && byKind(i)), note = '';
        if (!found.length) {
            found = inBudget.filter(byLand);
            if (found.length) note = "Nothing matched all 3 answers, so I'm showing both useful and fun gifts.";
        }
        if (!found.length) {
            found = inBudget.filter(byKind);
            if (found.length) note = 'Nothing in that hobby at that price, so I searched all my hobbies.';
        }
        if (!found.length) {
            found = inBudget;
            if (found.length) note = 'I searched every hobby at that price.';
        }
        return { found, note };
    };

    pages.quiz = () => {
        const q = ui.quiz, step = q.step;
        const done = step === 4 ? 3 : Math.max(step - 1, 0);
        const head = topbar({
            title: 'QUICK QUEST',
            cls: 'is-green',
            sub: 'Help me choose with a quiz',
            extra: `<div class="pips" aria-label="${step === 4 ? 'Quiz finished' : `Question ${Math.max(step, 1)} of 3`}">${[0, 1, 2].map(k => `<span${k < done ? ' class="on"' : ''}></span>`).join('')}</div>`
        });
        const story = `<div class="terminal"><p>&gt; ${STORY[step]}<span class="cursor" aria-hidden="true"></span></p></div>`;
        const answer = (a, wide = false) => `<button class="answer${wide ? ' is-wide' : ''}" type="button" data-action="quiz-answer" data-v="${esc(a.id)}">
                <span class="answer-label">${esc(a.label)}</span><span class="answer-flavor">${esc(a.flavor)}</span></button>`;
        const back = '<button class="back" type="button" data-action="quiz-back">◀ BACK</button>';
        let body = '';
        if (step === 0) {
            body = `<div class="quiz-intro" style="display:flex;flex-direction:column;gap:16px">
                    <h2>Not sure what to get me?</h2>
                    <p>Answer 3 quick questions and I'll suggest 3 gifts from my list. Just tap your answers. No typing.</p>
                    <ol><li>How much you want to spend</li><li>Which of my hobbies to shop for</li><li>Useful or just for fun</li></ol>
                    <button class="btn btn-green" type="button" data-action="quiz-start" style="min-height:60px;font-size:14px">▶ START THE QUIZ</button>
                </div>`;
        } else if (step >= 1 && step <= 3) {
            let question, list, two = false;
            if (step === 1) {
                question = 'How much do you want to spend?';
                list = QUIZ_BANDS.map(b => answer({ id: b.id, label: b.words, flavor: b.flavor }));
            } else if (step === 2) {
                question = 'Which of my hobbies do you want to shop for?';
                two = true;
                // Only hobbies that have something in the chosen budget, so the quiz never dead-ends
                const band = bandOf(q.budget);
                list = areaCounts(live.filter(i => inBand(i, band)))
                    .map(([id]) => answer({ id, label: areaName(id), flavor: LAND_FLAVOR[id] || 'Uncharted lands' }))
                    .concat(answer({ id: 'any', label: 'Anywhere, surprise me', flavor: 'Roll the dice' }, true));
            } else {
                question = 'What kind of gift?';
                list = KINDS.map(k => answer(k));
            }
            body = `<div style="display:flex;flex-direction:column;gap:14px">
                    <div style="display:flex;flex-direction:column;gap:4px"><span class="q-num">QUESTION ${step} OF 3</span><h2>${question}</h2></div>
                    <div class="answers${two ? ' is-two' : ''}">${list.join('')}</div>
                    ${back}
                </div>`;
        } else {
            const { found, note } = quizResults(q);
            const start = found.length ? (q.page * 3) % found.length : 0;
            const picks = found.slice(start, start + 3);
            const title = !found.length ? 'The chest is empty...' : picks.length === 1 ? 'Here is a gift that fits:' : `Here are ${picks.length} gifts that fit:`;
            body = `<div style="display:flex;flex-direction:column;gap:14px">
                    <h2>${title}</h2>
                    ${note ? `<p class="widened">${note}</p>` : ''}
                    ${found.length ? `<div class="rows">${picks.map(giftRow).join('')}</div>`
                        : '<p class="muted" style="font-size:16px">No treasure at that price right now. Try a different amount, or browse the whole list.</p>'}
                    <div class="btn-stack" style="margin-top:4px">
                        ${found.length > 3 ? '<button class="btn btn-green" type="button" data-action="quiz-more">SHOW 3 MORE</button>' : ''}
                        <button class="btn btn-dark" type="button" data-action="quiz-restart">NEW QUEST</button>
                        <a class="link-strong" style="align-self:center" href="${link('top/', { price: q.budget, area: q.land === 'any' ? '' : q.land })}">See every gift that fits</a>
                    </div>
                </div>`;
        }
        return `${head}<div class="quiz">${story}${body}</div>`;
    };

    // Already bought
    const dateLabel = iso => {
        const d = new Date(iso);
        if (!iso || Number.isNaN(d.getTime())) return 'Bought a while ago';
        const opts = { month: 'short', day: 'numeric' };
        if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
        return `Bought ${d.toLocaleDateString(undefined, opts)}`;
    };

    pages.bought = () => {
        const head = topbar({ title: 'LOOT CLAIMED', cls: 'is-gold', sub: "Gifts people have already bought for me, so you can see what's taken." });
        if (session.get('wl-spoilers') !== '1') {
            return `${head}<div class="gate">
                    <svg viewBox="0 0 9 8" shape-rendering="crispEdges" role="img" aria-label="Warning"><path fill="#FF7F7F" d="M4 0h1v1h-1zM3 1h3v2h-3zM2 3h5v2h-5zM1 5h7v2h-7zM0 7h9v1h-9z"/><path fill="#0F0D1A" d="M4 2h1v3h-1zM4 6h1v1h-1z"/></svg>
                    <div class="gate-title">SPOILER ZONE</div>
                    <p><strong>Josh, look away!</strong> This page shows the gifts people already bought for me.</p>
                    <button class="btn btn-gold" type="button" data-action="spoilers">I'M NOT JOSH, SHOW ME</button>
                    <a class="link-strong" href="${link('')}">Take me back</a>
                </div>`;
        }
        const bought = items.filter(i => i.purchased).sort((a, b) => String(b.purchasedAt || '').localeCompare(String(a.purchasedAt || '')));
        return `${head}
            <div class="stats">
                <div class="stat"><div class="stat-num" style="color:var(--gold)">${bought.length}</div><div class="stat-label">${bought.length === 1 ? 'gift' : 'gifts'} claimed</div></div>
                <div class="stat"><div class="stat-num" style="color:var(--green)">${live.length}</div><div class="stat-label">still up for grabs</div></div>
            </div>
            ${bought.length ? `<h2 class="section-kicker">NEWEST FIRST</h2>
                <div class="rows">${bought.map(it => `<div class="row">
                    <span class="row-media claimed">${photo(it)}<span class="claimed-stamp">CLAIMED</span></span>
                    <span class="row-body">
                        ${it.boughtRank ? `<span class="row-meta"><span class="tname">Was</span><span class="rank">#${it.boughtRank}</span>${LETTERS.includes(it.boughtTier) ? badge(it.boughtTier) : ''}</span>` : ''}
                        <span class="row-title clamp2">${esc(it.title)}</span>
                        <span class="tname" style="font-size:14px">${money(it.price)}${it.project ? ` · ${esc(areaName(it.project))}` : ''}</span>
                        <span class="when">${dateLabel(it.purchasedAt)}</span>
                    </span>
                </div>`).join('')}</div>`
                : '<div class="empty"><div class="empty-title" style="color:var(--gold)">NOTHING YET</div><p>Nobody has marked a gift as bought yet. Be the first!</p></div>'}
            <div class="list-foot"><button class="text-btn is-underlined" type="button" data-action="spoilers-hide">Hide spoilers again</button></div>`;
    };

    // Rendering
    const renderPage = () => {
        const page = pages[PAGE] || pages.home;
        const focusId = document.activeElement?.id;
        app.className = `app ${layouts[PAGE] || page.layout || ''}`;
        app.innerHTML = page();
        if (focusId) $(focusId)?.focus({ preventScroll: true });
    };

    // Gift sheet
    const sheet = $('sheet');
    let sheetId = null, sheetMode = 'view', justBought = null;

    const priceNote = it => {
        const p = prices.get(it.id);
        if (!p) return '';
        const when = new Date(p.at), today = when.toDateString() === new Date().toDateString();
        const checked = `Price checked ${today ? 'today' : when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}.`;
        if (!p.sale) return `<p class="price-note">${checked}</p>`;
        const usual = p.ref ? usualPrice(p) : '';
        const off = percentOff(it), label = off <= LABEL_MAX_OFF ? `<span aria-hidden="true">${money(p.price)}</span>` : '';
        return `${saleBar(off, { size: 'is-mid', label, saved: savedOn(it) })}
                <p class="price-note">${usual ? `${usual[0].toUpperCase()}${usual.slice(1)}. <strong>You save ${money(savedOn(it))}.</strong> ` : ''}${checked} Sales can end any time.</p>`;
    };

    const renderSheet = () => {
        const it = items.find(i => i.id === sheetId);
        if (!it) return sheet.close();
        const r = ranks.get(it.id);
        const url = safeUrl(it.url), vendor = it.vendor || hostOf(url);
        const area = it.project ? areaName(it.project) : '';
        const view = url ? `<a class="btn btn-cyan" href="${esc(url)}" target="_blank" rel="noopener noreferrer">VIEW AT ${esc((vendor || 'the store').toUpperCase())} ↗</a>` : '';
        const back = '<button class="back" type="button" data-action="close-sheet" style="align-self:center;margin:0">◀ BACK TO GIFTS</button>';
        let actions;
        if (it.purchased && justBought === it.id) {
            actions = `<div class="secured"><div class="secured-title">GIFT SECURED!</div>
                    <p>Thank you! It's hidden from the list now, so nobody doubles up.</p>
                    <button class="text-btn is-underlined" type="button" data-action="undo-mine">Oops, I didn't buy it</button></div>${back}`;
        } else if (it.purchased) {
            actions = `<p class="taken"><strong>Someone is already getting this one.</strong> Pick another gift so it isn't bought twice.</p>${back}`;
        } else if (sheetMode === 'confirm') {
            actions = `<div class="confirm-box">
                    <p><strong>Did you buy this gift?</strong> I'll hide it for everyone else so nobody buys it twice.</p>
                    <button class="btn btn-green" type="button" data-action="confirm-buy">YES, I BOUGHT IT</button>
                    <button class="text-btn" type="button" data-action="cancel-buy">No, go back</button>
                </div>`;
        } else {
            actions = `<div class="btn-stack">${view}<button class="btn btn-outline-green" type="button" data-action="buy">I BOUGHT THIS</button></div>${back}`;
        }
        sheet.innerHTML = `<div class="sheet-handle" aria-hidden="true"></div>
            <div class="sheet-body">
                <div class="sheet-photo">${photo(it)}</div>
                <div class="sheet-meta">
                    ${r ? `<span class="rank">#${r.rank}</span>${badge(r.tier)}<span class="tier-word c-${r.tier}">${TIER_NAMES[r.tier]}</span>` : ''}
                    ${area ? `<span class="area">${esc(area)}</span>` : ''}
                </div>
                <h2 class="sheet-title" id="sheet-title">${esc(it.title)}</h2>
                <p class="sheet-price"><strong>${money(costOf(it))}</strong>${vendor ? `<span>at ${esc(vendor)}</span>` : ''}${onSale(it) ? `<b class="sheet-off">${offText(it)}</b>` : ''}</p>
                ${priceNote(it)}
                ${it.why ? `<div class="sheet-section"><h3 style="color:var(--green)">WHY I WANT IT</h3><p>${esc(it.why)}</p></div>` : ''}
                ${it.notes ? `<div class="sheet-section is-note"><h3 style="color:var(--gold)">GOOD TO KNOW</h3><p>${esc(it.notes)}</p></div>` : ''}
                ${actions}
            </div>`;
    };

    const openGift = (id, push = true) => {
        const it = items.find(i => i.id === id);
        if (!it || !isLive(it)) return false;
        sheetId = id;
        sheetMode = 'view';
        justBought = null;
        renderSheet();
        if (!sheet.open) sheet.showModal();
        sheet.querySelector('.sheet-body').scrollTop = 0;
        if (push) setParams({ gift: id }, true, { sheet: true });
        return true;
    };

    const confirmBuy = async btn => {
        const id = sheetId;
        btn.disabled = true;
        btn.textContent = 'SAVING…';
        try {
            let outcome = 'bought';
            await mutate(rec => {
                const it = rec.items.find(i => i.id === id);
                if (!it || it.purchased) { outcome = it ? 'taken' : 'gone'; return false; }
                // Remember where it sat, for the "Already bought" page
                const visible = liveOf(rec.items), at = visible.indexOf(it);
                if (at >= 0) { it.boughtRank = at + 1; it.boughtTier = tierFor(at + 1, visible.length); }
                it.purchased = true;
                it.purchasedAt = new Date().toISOString();
            });
            sheetMode = 'view';
            renderPage();
            if (outcome === 'bought') { justBought = id; sfx('buy'); }
            else toast(outcome === 'taken' ? 'Someone already bought this one.' : 'That gift was taken off the list.');
            if (sheet.open) renderSheet();
        } catch {
            btn.disabled = false;
            btn.textContent = 'YES, I BOUGHT IT';
            toast(SAVE_FAIL);
        }
    };

    // Lets someone take back a purchase they marked by mistake, but only from the same open sheet
    const undoMine = async btn => {
        const id = justBought;
        btn.disabled = true;
        try {
            await mutate(rec => {
                const it = rec.items.find(i => i.id === id);
                if (!it || !it.purchased) return false;
                it.purchased = false;
            });
            justBought = null;
            renderPage();
            toast("Okay, it's back on the list.");
            if (sheet.open) renderSheet();
        } catch {
            btn.disabled = false;
            toast(SAVE_FAIL);
        }
    };

    // Events
    const actions = {
        open: el => { if (openGift(el.dataset.id)) sfx('open'); },
        'close-sheet': () => sheet.close(),
        buy: () => { sheetMode = 'confirm'; renderSheet(); sheet.querySelector('[data-action="confirm-buy"]')?.focus(); },
        'cancel-buy': () => { sheetMode = 'view'; renderSheet(); },
        'confirm-buy': el => { if (!el.disabled) confirmBuy(el); },
        'undo-mine': el => { if (!el.disabled && justBought) undoMine(el); },
        price: el => { setParams({ price: el.dataset.band }); renderPage(); },
        sort: el => { setParams({ sort: el.dataset.sort }); renderPage(); },
        world: el => { setParams({ world: el.dataset.world, price: null }, true, { world: true }); renderPage(); window.scrollTo(0, 0); },
        worlds: () => { if (history.state?.world) history.back(); else { setParams({ world: null, price: null }); renderPage(); } },
        how: () => { ui.how = !ui.how; renderPage(); },
        'quiz-start': () => { ui.quiz = { step: 1, page: 0 }; sfx('pick'); renderPage(); },
        'quiz-answer': el => {
            const q = ui.quiz, v = el.dataset.v;
            if (q.step === 1) q.budget = v;
            else if (q.step === 2) q.land = v;
            else if (q.step === 3) q.kind = v;
            q.step = Math.min(q.step + 1, 4);
            q.page = 0;
            sfx(q.step === 4 ? 'unlock' : 'pick');
            renderPage();
            window.scrollTo(0, 0);
        },
        'quiz-back': () => { ui.quiz.step = Math.max(ui.quiz.step - 1, 0); renderPage(); },
        'quiz-more': () => { ui.quiz.page++; renderPage(); },
        'quiz-restart': () => { ui.quiz = { step: 0, page: 0 }; renderPage(); },
        spoilers: () => { session.set('wl-spoilers', '1'); renderPage(); },
        'spoilers-hide': () => { session.set('wl-spoilers', '0'); renderPage(); window.scrollTo(0, 0); }
    };
    const changes = {
        area: el => { setParams({ area: el.value }); renderPage(); }
    };
    const inputs = {};
    const forms = {};

    const bind = () => {
        document.addEventListener('click', e => {
            const el = e.target.closest('[data-action]');
            if (el && actions[el.dataset.action]) actions[el.dataset.action](el, e);
        });
        document.addEventListener('change', e => {
            const el = e.target.closest('[data-change]');
            if (el && changes[el.dataset.change]) changes[el.dataset.change](el, e);
        });
        document.addEventListener('input', e => {
            const el = e.target.closest('[data-input]');
            if (el && inputs[el.dataset.input]) inputs[el.dataset.input](el, e);
        });
        document.addEventListener('submit', e => {
            const form = e.target.closest('[data-form]');
            if (!form || !forms[form.dataset.form]) return;
            e.preventDefault();
            forms[form.dataset.form](form, e);
        });
        // A photo that fails to load becomes a pixel "?" box
        document.addEventListener('error', e => {
            const t = e.target;
            if (t instanceof HTMLImageElement && t.hasAttribute('data-fallback')) t.outerHTML = PH;
        }, true);
        // Tapping the dimmed backdrop closes the sheet
        sheet.addEventListener('click', e => { if (e.target === sheet) sheet.close(); });
        sheet.addEventListener('close', () => {
            sheetId = null;
            if (!params().has('gift')) return;
            if (history.state?.sheet) history.back(); else setParams({ gift: null });
        });
        window.addEventListener('popstate', () => {
            const gift = params().get('gift');
            if (sheet.open && !gift) sheet.close();
            renderPage();
            if (gift && !sheet.open) openGift(gift, false);
        });
    };

    // Shared with admin.js
    window.WL = {
        ROOT, PAGE, LETTERS, TIER_NAMES, BANDS, NO_AREA, SAVE_FAIL,
        get record() { return record; }, get items() { return items; }, get projects() { return projects; },
        get live() { return live; }, get ranks() { return ranks; }, get offline() { return offline; },
        $, esc, safeUrl, hostOf, slug, uniqueId, toPrice, money, store, toast, sfx, link, params, setParams,
        isRanked, isLive, byPos, liveOf, tierFor, tierRanges, tierSizes, normalize, mutate, load,
        checkPass, makeAuth, setAuth, photo, badge, PH, areaName, areaKey, projectOf, topbar, emptyBox, giftsWord,
        pages, layouts, actions, changes, inputs, forms, renderPage
    };

    // Init
    const init = async () => {
        bind();
        app.innerHTML = '<div class="loading" role="status"><div class="loading-bar" aria-hidden="true"><span></span><span></span><span></span><span></span></div>LOADING…</div>';
        const [, storePrices] = await Promise.all([load(), fetchPrices()]);
        applyPrices(storePrices);
        renderPage();
        // A message carried over from the previous page, like "Changes saved"
        const note = session.get('wl-flash');
        if (note) { session.set('wl-flash', ''); toast(note); }
        const gift = params().get('gift');
        if (gift && !openGift(gift, false)) setParams({ gift: null });
    };

    // Scripts sit at the end of <body>, so admin.js has registered its pages by DOMContentLoaded
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else setTimeout(init, 0);
})();
