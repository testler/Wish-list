/* Josh's Wishlist admin: inventory, add and edit gifts, place new gifts, rank everything, fine-tune the order.
   Loads after app.js and plugs its pages into window.WL. */
(() => {
    'use strict';

    const W = window.WL;
    const { esc, link, money, photo, badge, toast, sfx, store, mutate, $ } = W;
    const ROUNDS = 5;
    const SESSION_KEY = 'wl-rank-session';
    const STORES = [
        [/(^|\.)amazon\./, 'Amazon'], [/starkbros/, "Stark Bro's"], [/thearmypainter/, 'The Army Painter'],
        [/homedepot/, 'Home Depot'], [/lowes/, "Lowe's"], [/walmart/, 'Walmart'], [/target\.com/, 'Target'],
        [/bambulab|bblcdn/, 'Bambu Lab'], [/etsy/, 'Etsy'], [/ebay/, 'eBay'], [/bestbuy/, 'Best Buy']
    ];

    let admin = store.get('wishlist-admin', false) === true;
    const flash = msg => { try { sessionStorage.setItem('wl-flash', msg); } catch {} };
    const go = (path, query) => { location.href = link(path, query); };
    const now = () => new Date().toISOString();

    const statusOf = it => (it.purchased ? 'bought' : !W.isRanked(it) ? 'spot' : it.outOfStock ? 'out' : 'live');
    const waiting = () => W.items.filter(i => statusOf(i) === 'spot');
    const areaOptions = (current, withNew = true) => `<option value="">No area</option>
        ${[...W.projects].sort((a, b) => a.name.localeCompare(b.name)).map(p => `<option value="${esc(p.id)}"${p.id === current ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}
        ${withNew ? '<option value="__new">+ New area…</option>' : ''}`;
    const storeName = url => {
        const host = W.hostOf(url);
        return host ? (STORES.find(([re]) => re.test(host))?.[1] || host) : '';
    };
    // Visible list order after moving `id` to index `at` (in the list without it)
    const withInserted = (list, it, at) => { const out = list.filter(x => x.id !== it.id); out.splice(at, 0, it); return out; };
    // Put a new order of some ranked ids back into the full ranked list, leaving everyone else in their slots
    const mergeOrder = (rec, ids) => {
        const full = rec.items.filter(W.isRanked).sort(W.byPos);
        const byId = new Map(full.map(x => [x.id, x]));
        const order = ids.filter(id => byId.has(id));
        const set = new Set(order);
        let k = 0;
        full.forEach((x, slot) => { if (set.has(x.id)) full[slot] = byId.get(order[k++]); });
        full.forEach((x, n) => { x.pos = n + 1; });
    };

    const head = ({ back = ['admin/', '◀ Inventory'], title, sub = '', extra = '' }) => `<header class="topbar">
            <div class="topbar-row">${back ? `<a class="link-strong" href="${link(back[0])}">${back[1]}</a>` : '<span></span>'}<span class="admin-tag">ADMIN</span></div>
            <div class="admin-head"><h1 class="view-title is-small">${title}</h1>${sub ? `<p class="view-sub">${sub}</p>` : ''}</div>
            ${extra}
        </header>`;
    const steps = now => `<ol class="steps" aria-label="Steps">${['1 DETAILS', '2 FIND SPOT', '3 LIVE'].map((s, k) =>
        `<li class="${k < now ? 'is-done' : k === now ? 'is-now' : ''}"${k === now ? ' aria-current="step"' : ''}>${s}${k < now ? ' ✓' : ''}</li>`).join('')}</ol>`;
    const rankLine = it => {
        const r = W.ranks.get(it.id);
        return r ? `<span class="rank">#${r.rank}</span>${badge(r.tier)}` : '';
    };

    // Login
    const loginView = () => `${head({ back: ['', '◀ Back to the wishlist'], title: 'ADMIN' })}
        <form class="panel form" data-form="login" style="margin-top:18px">
            <h2>LOG IN</h2>
            <div class="field"><label class="field-name" for="admin-pass">Password</label>
                <input id="admin-pass" class="input" type="password" autocomplete="current-password" autofocus></div>
            <p id="admin-error" class="form-error" hidden>That password isn't right.</p>
            <button class="btn btn-green" type="submit">LOG IN</button>
        </form>`;
    const guarded = (render, layout = 'is-narrow') => {
        const page = () => (admin ? render() : loginView());
        page.layout = layout;
        return page;
    };

    // ---------- Inventory ----------

    const imgState = new Map(); // photo url -> 'pending' | 'ok' | 'bad'
    const checkImages = () => {
        const pending = [...new Set(W.items.map(i => W.safeUrl(i.image)).filter(u => u && !imgState.has(u)))];
        let left = pending.length;
        pending.forEach(u => {
            imgState.set(u, 'pending');
            const img = new Image();
            img.onload = img.onerror = e => {
                imgState.set(u, e.type === 'load' ? 'ok' : 'bad');
                if (--left === 0 && W.PAGE === 'admin' && admin) renderInventoryList();
            };
            img.src = u;
        });
    };
    const issues = it => {
        const out = [];
        const img = W.safeUrl(it.image);
        if (!img) out.push('No photo');
        else if (imgState.get(img) === 'bad') out.push('Photo broken');
        if (!W.safeUrl(it.url)) out.push('No link');
        if (!it.price) out.push('No price');
        return out;
    };

    const inv = { filter: 'live', query: '' };
    const INV_FILTERS = {
        live: ['On the list', it => ['live', 'spot'].includes(statusOf(it))],
        spot: ['Needs a spot', it => statusOf(it) === 'spot'],
        fix: ['Needs a fix', it => !it.purchased && issues(it).length > 0],
        out: ['Out of stock', it => statusOf(it) === 'out'],
        bought: ['Bought', it => it.purchased]
    };
    const invSort = (a, b) => {
        const order = { spot: 0, live: 1, out: 2, bought: 3 };
        const sa = statusOf(a), sb = statusOf(b);
        if (sa !== sb) return order[sa] - order[sb];
        if (sa === 'bought') return String(b.purchasedAt || '').localeCompare(String(a.purchasedAt || ''));
        return (a.pos || 0) - (b.pos || 0);
    };
    const invRow = it => {
        const st = statusOf(it), fix = issues(it);
        const pill = st === 'spot' ? '<span class="status status-spot">Needs a spot</span>'
            : st === 'out' ? '<span class="status status-out">Out of stock</span>'
            : st === 'bought' ? '<span class="status status-bought">Bought</span>'
            : fix.length ? `<span class="status status-fix">${esc(fix[0])}</span>` : '';
        const label = st === 'spot' ? '<span class="rank">NEW</span>' : st === 'live' ? `<span class="rank">#${W.ranks.get(it.id).rank}</span>` : '';
        const href = st === 'spot' ? link('admin/place/', { id: it.id }) : link('admin/gift/', { id: it.id });
        return `<a class="arow${st === 'bought' || st === 'out' ? ' is-faded' : ''}" href="${href}">
                <span class="arow-thumb">${photo(it)}</span>
                <span class="arow-text">
                    <span class="arow-title clamp2">${esc(it.title)}</span>
                    <span class="arow-sub">${label}<span class="price">${money(it.price)}</span>${it.project ? `<span class="muted">${esc(W.areaName(it.project))}</span>` : ''}</span>
                </span>
                ${pill}
            </a>`;
    };
    const invList = () => {
        const q = inv.query.toLowerCase();
        const list = W.items.filter(INV_FILTERS[inv.filter][1])
            .filter(it => !q || `${it.title} ${it.vendor} ${W.areaName(it.project)}`.toLowerCase().includes(q))
            .sort(invSort);
        return list.length ? list.map(invRow).join('')
            : `<p class="muted" style="text-align:center;padding:16px 0">${inv.filter === 'fix' && !q ? 'Nothing needs fixing. All good!' : 'No gifts here.'}</p>`;
    };
    const invChips = () => Object.entries(INV_FILTERS).map(([key, [label, test]]) =>
        `<button class="chip" type="button" data-action="inv-filter" data-filter="${key}" aria-pressed="${inv.filter === key}">${label} <span class="chip-count">(${W.items.filter(test).length})</span></button>`).join('');
    const renderInventoryList = () => {
        const list = $('inv-list'), chips = $('inv-chips');
        if (list) list.innerHTML = invList();
        if (chips) chips.innerHTML = invChips();
    };

    const rankStatus = () => {
        const s = loadSession();
        if (!s) return W.record.rankedAt ? ['Start fresh', 'Rank every gift again'] : ['Not done yet', 'Rank every gift'];
        const st = sessionState(s);
        return st.done ? ['Ready to apply', 'All rounds done'] : [`Round ${st.round} of ${ROUNDS}`, 'Pick up where you left off'];
    };

    const areaForm = p => `<form class="area-row" data-form="save-area" data-id="${p ? esc(p.id) : ''}">
            <div class="area-row-head"><strong>${p ? esc(p.name) : 'New area'}</strong>
                ${p ? `<span class="muted" style="font-size:13px">${W.giftsWord(W.items.filter(i => i.project === p.id).length)}</span>` : ''}</div>
            <div class="field"><label class="field-name" for="an-${p ? esc(p.id) : 'new'}">Name</label>
                <input id="an-${p ? esc(p.id) : 'new'}" class="input" name="name" value="${p ? esc(p.name) : ''}" required></div>
            <div class="field"><label class="field-name" for="ad-${p ? esc(p.id) : 'new'}">Description <span>shown at the top of its world</span></label>
                <textarea id="ad-${p ? esc(p.id) : 'new'}" class="textarea" name="description" rows="2">${p ? esc(p.description) : ''}</textarea></div>
            <div class="btn-pair">
                <button class="btn btn-dark btn-plain" type="submit" style="min-height:48px">${p ? 'Save' : 'Add area'}</button>
                ${p ? `<button class="btn btn-dark btn-plain" type="button" data-action="del-area" data-id="${esc(p.id)}" style="min-height:48px;color:var(--red)">Delete</button>` : ''}
            </div>
        </form>`;

    W.pages.admin = guarded(() => {
        checkImages();
        const wait = waiting();
        const [rankMain, rankSub] = rankStatus();
        return `${head({ back: ['', '◀ View the site'], title: 'INVENTORY', sub: 'Add, edit and rank your gifts.' })}
            <div class="admin">
                <a class="btn btn-green" href="${link('admin/gift/')}" style="min-height:60px;font-size:13px;margin:0 3px">+ ADD A GIFT</a>
                ${wait.length ? `<a class="banner" href="${link('admin/place/', { id: wait[0].id })}">
                    <span class="banner-title">${wait.length} GIFT${wait.length === 1 ? '' : 'S'} NEED${wait.length === 1 ? 'S' : ''} A SPOT ▶</span>
                    <span class="banner-text">Visitors won't see ${wait.length === 1 ? 'it' : 'them'} until placed. About ${Math.max(1, Math.ceil(Math.log2(W.live.length + 1)))} quick picks each.</span></a>` : ''}
                ${!W.record.rankedAt && !loadSession() && W.live.length > 1 ? `<a class="banner" href="${link('admin/rank/')}">
                    <span class="banner-title">YOUR RANKS ARE A ROUGH GUESS ▶</span>
                    <span class="banner-text">The numbers came from your old letters, cheapest first. A full re-rank sets them for real: about ${ROUNDS * Math.floor(W.live.length / 2)} quick picks, and you can stop any time.</span></a>` : ''}
                <div class="tools">
                    <a class="tool" href="${link('admin/rank/')}"><span class="tool-kicker" style="color:var(--gold)">FULL RE-RANK</span><span class="tool-main">${rankMain}</span><span class="tool-sub">${rankSub}</span></a>
                    <a class="tool" href="${link('admin/order/')}"><span class="tool-kicker" style="color:var(--cyan)">FINAL ORDER</span><span class="tool-main">${W.live.length} ranked</span><span class="tool-sub">Drag to fine-tune</span></a>
                </div>
                <div class="field-row"><label class="field-label" for="inv-search">FIND</label>
                    <input id="inv-search" class="input" type="search" placeholder="Search gifts" autocomplete="off" data-input="inv-search" value="${esc(inv.query)}"></div>
                <div class="chips" id="inv-chips" role="group" aria-label="Show">${invChips()}</div>
                <div class="arows" id="inv-list">${invList()}</div>

                <details class="panel" style="margin-top:12px">
                    <summary class="panel-summary">AREAS (${W.projects.length})</summary>
                    <div class="form" style="margin-top:14px">${W.projects.map(areaForm).join('')}${areaForm(null)}</div>
                </details>
                <details class="panel">
                    <summary class="panel-summary">PASSWORD</summary>
                    <form class="form" data-form="change-pass" style="margin-top:14px">
                        <div class="field"><label class="field-name" for="new-pass">New password <span>6 or more characters</span></label>
                            <input id="new-pass" class="input" type="password" autocomplete="new-password"></div>
                        <button class="btn btn-dark btn-plain" type="submit" style="min-height:48px">Change password</button>
                    </form>
                </details>
                <button class="text-btn" type="button" data-action="logout">Log out</button>
            </div>`;
    });

    // ---------- Add or edit a gift ----------

    const giftForm = it => {
        const editing = Boolean(it);
        const v = it || { title: '', price: '', vendor: '', project: '', url: '', image: '', why: '', notes: '', kind: '' };
        const kind = v.kind || '';
        const counter = (id, text, max) => `<span id="${id}"${text.length > max ? ' class="is-over"' : ''}>${text.length}/${max}</span>`;
        const preview = `<div class="field">
                <span class="kicker-small">PREVIEW, HOW VISITORS SEE IT</span>
                <div class="row" style="margin:0 3px">
                    <span class="row-media" id="pv-img">${photo(v)}</span>
                    <span class="row-body">
                        <span class="row-meta">${editing && W.ranks.get(it.id) ? rankLine(it) : '<span class="rank">#?</span><span class="tname">Rank comes next</span>'}</span>
                        <span class="row-title clamp2" id="pv-title">${esc(v.title) || 'Gift name'}</span>
                        <span class="row-why clamp2" id="pv-why">${esc(v.why)}</span>
                        <span class="row-price" id="pv-price">${v.price === '' ? '$?' : money(v.price)}</span>
                    </span>
                </div>
            </div>`;
        const st = editing ? statusOf(it) : 'new';
        const rankCard = editing ? `<div class="rank-card">
                <div class="rank-card-top">
                    <span class="arow-thumb">${photo(it)}</span>
                    <div style="display:flex;flex-direction:column;gap:4px">
                        <span style="display:flex;align-items:center;gap:8px">${st === 'live' ? `${rankLine(it)}<strong class="c-${W.ranks.get(it.id).tier}">${W.TIER_NAMES[W.ranks.get(it.id).tier]}</strong>` : `<strong>${{ spot: 'Needs a spot', out: 'Out of stock', bought: 'Bought' }[st]}</strong>`}</span>
                        <span class="muted" style="font-size:13px">${{ live: 'On the list', spot: "Hidden until it's placed", out: 'Hidden, spot saved', bought: 'On the Already bought page' }[st]}</span>
                    </div>
                </div>
                <div class="btn-pair">
                    <a class="mini-btn is-gold" href="${link('admin/place/', { id: it.id })}">${st === 'spot' ? 'Find its spot' : 'Re-rank it'}</a>
                    ${W.isRanked(it) ? `<a class="mini-btn" href="${link('admin/order/', { focus: it.id })}">Move by hand</a>` : '<span></span>'}
                </div>
            </div>` : '';

        return `<form class="form" data-form="save-gift" data-id="${editing ? esc(it.id) : ''}" novalidate>
                ${rankCard}
                <div class="field"><label class="field-name" for="g-url">Link to the product</label>
                    <input id="g-url" class="input" name="url" type="url" inputmode="url" placeholder="https://" value="${esc(v.url)}" data-input="g-url" autocomplete="off">
                    <span class="field-hint is-good" id="g-store-hint">${v.url ? `Store: ${esc(v.vendor || storeName(v.url))}` : 'Paste a link and the store fills in'}</span></div>
                <div class="field"><label class="field-name" for="g-title">Name ${counter('g-title-count', v.title, 60)}</label>
                    <input id="g-title" class="input" name="title" value="${esc(v.title)}" data-input="count" data-counter="g-title-count" data-max="60" data-preview="pv-title" required>
                    <span class="field-hint">Brand + what it is + key spec. Cards show 2 lines.</span></div>
                <div class="field-pair">
                    <div class="field"><label class="field-name" for="g-price">Price ($)</label>
                        <input id="g-price" class="input" name="price" type="number" inputmode="decimal" step="0.01" min="0" value="${v.price === '' ? '' : v.price}" data-input="price" data-orig="${v.price === '' ? '' : v.price}"></div>
                    <div class="field"><label class="field-name" for="g-vendor">Store</label>
                        <input id="g-vendor" class="input" name="vendor" value="${esc(v.vendor)}" placeholder="Amazon" data-auto="${editing ? '' : '1'}" data-input="vendor"></div>
                </div>
                <p class="note-gold" id="g-price-note" hidden>A new price keeps its rank. It only moves it in Best bang for the buck.</p>
                <div class="field"><label class="field-name" for="g-area">Area</label>
                    <select id="g-area" class="select" name="project" data-change="g-area" style="min-height:48px">${areaOptions(v.project)}</select>
                    <input id="g-new-area" class="input" name="newArea" placeholder="Name the new area" hidden></div>
                <div class="photo-field">
                    <div class="field"><label class="field-name" for="g-image">Photo link</label>
                        <input id="g-image" class="input" name="image" type="url" inputmode="url" placeholder="https://" value="${esc(v.image)}" data-input="image" autocomplete="off"></div>
                    <span class="photo-preview" id="g-photo">${photo(v)}</span>
                </div>
                <div class="field"><label class="field-name" for="g-why">Why I want it ${counter('g-why-count', v.why, 120)}</label>
                    <textarea id="g-why" class="textarea" name="why" rows="3" data-input="count" data-counter="g-why-count" data-max="120" data-preview="pv-why">${esc(v.why)}</textarea>
                    <span class="field-hint">One fun sentence. Cards show the first 2 lines.</span></div>
                <div class="field"><label class="field-name" for="g-notes">Good to know <span>optional</span></label>
                    <textarea id="g-notes" class="textarea" name="notes" rows="3">${esc(v.notes)}</textarea>
                    <span class="field-hint">Exact model, size, or a part it needs.</span></div>
                <fieldset class="field" style="border:0;padding:0">
                    <legend class="field-name" style="margin-bottom:6px">For the quiz, is it…</legend>
                    <input type="hidden" name="kind" id="g-kind" value="${esc(kind)}">
                    <div class="toggle-pair">${[['useful', 'Useful'], ['fun', 'Just for fun'], ['', 'Not sure']].map(([k, label]) =>
                        `<button class="toggle" type="button" data-action="kind" data-kind="${k}" aria-pressed="${kind === k}">${label}</button>`).join('')}</div>
                </fieldset>
                ${editing ? `<div class="field">
                    <span class="kicker-small">STATUS</span>
                    <input type="hidden" name="outOfStock" id="g-out" value="${it.outOfStock ? '1' : ''}">
                    <button class="switch" type="button" role="switch" aria-checked="${Boolean(it.outOfStock)}" data-action="toggle-out">
                        <span class="switch-track" aria-hidden="true"></span>
                        <span class="switch-text"><strong>Out of stock</strong><span>Hides it from visitors but keeps its spot, so it comes back in the same place.</span></span>
                    </button>
                    <input type="hidden" name="purchased" id="g-bought" value="${it.purchased ? '1' : ''}">
                    <button class="ctl" type="button" data-action="toggle-bought" id="g-bought-btn" style="box-shadow:inset 0 0 0 2px ${it.purchased ? 'var(--green)' : 'var(--line)'}">${it.purchased ? 'Bought. Tap to undo the purchase' : 'Mark as bought'}</button>
                </div>` : preview}
                <p class="form-error" id="g-error" hidden></p>
                <div class="btn-stack" style="margin-top:4px">
                    ${editing
                        ? '<button class="btn btn-green" type="submit" name="go" value="save" style="min-height:60px;font-size:13px">SAVE CHANGES</button>'
                        : `<button class="btn btn-green" type="submit" name="go" value="place" style="min-height:60px">SAVE &amp; FIND ITS SPOT ▶</button>
                           <button class="text-btn" type="submit" name="go" value="later">Save for later</button>`}
                    ${editing ? `<button class="text-btn is-danger" type="button" data-action="del-gift" data-id="${esc(it.id)}">Delete this gift</button>
                        <div class="danger-box" id="del-box" hidden>
                            <p><strong>Delete for good?</strong> This can't be undone. If it's only gone from the store for now, use Out of stock instead.</p>
                            <div class="btn-pair">
                                <button class="btn btn-dark btn-plain" type="button" data-action="del-cancel" style="min-height:48px">Keep it</button>
                                <button class="btn btn-red btn-plain" type="button" data-action="del-confirm" data-id="${esc(it.id)}" style="min-height:48px">Yes, delete</button>
                            </div>
                        </div>` : ''}
                </div>
            </form>`;
    };

    W.pages['admin-gift'] = guarded(() => {
        const id = W.params().get('id');
        const it = id ? W.items.find(i => i.id === id) : null;
        if (id && !it) {
            return `${head({ title: 'EDIT GIFT' })}${W.emptyBox('That gift is gone. It may have been deleted.')}`;
        }
        return `${head({ title: it ? 'EDIT GIFT' : 'ADD A GIFT', extra: it ? '' : steps(0) })}
            <div class="admin">${giftForm(it)}</div>`;
    });

    // ---------- Find its spot (binary search with VS picks) ----------

    const place = { id: null, history: [], live: false, result: null };
    const ladderFor = id => W.live.filter(x => x.id !== id);
    const replay = (ladder, history) => {
        let lo = 0, hi = ladder.length;
        for (const c of history) {
            if (lo >= hi) break;
            const mid = Math.floor((lo + hi) / 2);
            if (c === 'new') hi = mid;
            else if (c === 'old') lo = mid + 1;
            else { lo = mid + 1; hi = mid + 1; }
        }
        return { lo, hi: Math.max(lo, hi) };
    };
    const vsCard = (it, tag, cls, action) => `<button class="vs-card ${cls}" type="button" data-action="${action}">
            <span class="vs-media">${photo(it)}</span>
            <span class="vs-text">
                <span class="vs-tag ${cls}">${tag}</span>
                <span class="vs-title clamp2">${esc(it.title)}</span>
                <span class="vs-price">${money(it.price)}</span>
                ${it.project ? `<span class="vs-area">${esc(W.areaName(it.project))}</span>` : ''}
            </span>
        </button>`;

    W.pages['admin-place'] = guarded(() => {
        let id = W.params().get('id');
        if (!id) {
            const next = waiting()[0];
            if (!next) {
                return `${head({ title: 'FIND ITS SPOT' })}
                    <div class="admin"><div class="empty"><div class="empty-title" style="color:var(--green)">ALL PLACED</div><p>No gifts are waiting for a spot.</p></div>
                    <a class="btn btn-green" href="${link('admin/gift/')}">+ ADD A GIFT</a></div>`;
            }
            id = next.id;
            W.setParams({ id });
        }
        if (place.id !== id) Object.assign(place, { id, history: [], live: false, result: null });
        const it = W.items.find(i => i.id === id);
        if (!it) return `${head({ title: 'FIND ITS SPOT' })}${W.emptyBox('That gift is gone. It may have been deleted.')}`;
        const rerank = W.isRanked(it);
        const ladder = ladderFor(id);
        const { lo, hi } = replay(ladder, place.history);
        const done = lo >= hi;
        const n = ladder.length;
        const low = lo + 1, high = hi + 1; // possible ranks for the gift, 1-based, in a list of n + 1
        const total = n + 1;
        const range = `<div class="range">
                <div class="progress-line"><strong style="color:var(--ink)">${done ? 'Spot found' : low === high ? `#${low}` : `Somewhere in #${low}–#${high}`}</strong>
                    <span>${done ? `${place.history.length} pick${place.history.length === 1 ? '' : 's'}` : `Pick ${place.history.length + 1}, ${Math.ceil(Math.log2(hi - lo + 1))} left at most`}</span></div>
                <div class="range-track" aria-hidden="true">
                    <span class="range-fill" style="left:${((low - 1) / total * 100).toFixed(2)}%;width:${Math.max(1.2, (high - low + 1) / total * 100).toFixed(2)}%"></span>
                    <span class="range-tick" style="left:25%"></span><span class="range-tick" style="left:50%"></span><span class="range-tick" style="left:75%"></span>
                </div>
                <div class="range-letters" aria-hidden="true">${W.LETTERS.map(l => `<span class="c-${l}">${l}</span>`).join('')}</div>
            </div>`;
        const intro = rerank && !place.live ? `<p class="note-gold">${it.purchased || it.outOfStock ? 'This gift is hidden right now. Placing it saves its spot for later.' : `It's #${W.ranks.get(id)?.rank ?? '?'} now. Publishing moves it to the new spot.`}</p>` : '';

        let body;
        if (!done) {
            const mid = Math.floor((lo + hi) / 2), vs = ladder[mid], r = W.ranks.get(vs.id);
            body = `<div class="vs-wrap">
                    <h2 class="vs-prompt">Which do you want more?</h2>
                    ${vsCard(it, rerank ? 'THIS GIFT' : 'NEW', 'is-new', 'place-new')}
                    <div class="vs-divider" aria-hidden="true"><span>VS</span></div>
                    ${vsCard(vs, `#${r.rank} · ${r.tier}`, 'is-p2', 'place-old')}
                    <div class="btn-pair" style="margin-top:4px">
                        <button class="ctl" type="button" data-action="place-tie">Too close, put it here</button>
                        <button class="ctl" type="button" data-action="place-undo"${place.history.length ? '' : ' disabled'}>↶ Undo</button>
                    </div>
                </div>`;
        } else {
            const rank = lo + 1;
            const after = withInserted(ladder, it, lo);
            const tier = W.tierFor(rank, after.length);
            const above = ladder[lo - 1], below = ladder[lo];
            // Which other gifts change letter because of this move
            const before = new Map(W.live.map(x => [x.id, W.ranks.get(x.id).tier]));
            const changed = after.map((x, k) => [x, before.get(x.id), W.tierFor(k + 1, after.length)])
                .filter(([x, was, nowTier]) => x.id !== id && was && was !== nowTier);
            const shift = [rerank && W.isLive(it) ? 'The gifts between its old and new spot shift by one.' : 'Everything below it moves down one spot.']
                .concat(changed.length > 3 ? [`${changed.length} gifts change letters.`]
                    : changed.map(([x, was, nowTier]) => `${esc(x.title.split(' (')[0])} goes from ${was} to ${nowTier}.`)).join(' ');
            const neighbor = (x, label, cls = '') => `<div class="neighbor ${cls}"><span class="rank">${label}</span>${photo(x)}<span class="neighbor-title clamp2">${esc(x.title)}</span></div>`;
            const nextWaiting = waiting().find(x => x.id !== id);
            body = `<div class="vs-wrap">
                    <div class="placed-box">
                        <span class="placed-title">${place.live ? 'LIVE!' : 'SPOT FOUND!'}</span>
                        <span class="placed-rank"><span class="rank">#${rank}</span>${badge(tier)}<strong class="c-${tier}">${W.TIER_NAMES[tier]}</strong></span>
                    </div>
                    <div class="neighbors">
                        ${above ? neighbor(above, `#${lo}`) : ''}
                        ${neighbor(it, `#${rank}`, 'is-new')}
                        ${below ? neighbor(below, `#${rank + 1}`) : ''}
                    </div>
                    <p class="shift-msg">${shift}</p>
                    ${place.live
                        ? `<p style="text-align:center;font-size:17px"><strong style="color:var(--green)">It's live!</strong> Visitors can see it now in every view.</p>
                           <div class="btn-stack">
                               ${nextWaiting ? `<a class="btn btn-gold" href="${link('admin/place/', { id: nextWaiting.id })}">PLACE THE NEXT ONE ▶</a>` : ''}
                               <a class="btn btn-dark" href="${link('admin/gift/')}">+ ADD ANOTHER</a>
                               <a class="link-strong" style="align-self:center" href="${link('top/', { gift: id })}">See it on the site</a>
                               <a class="link-strong" style="align-self:center" href="${link('admin/')}">Back to inventory</a>
                           </div>`
                        : `<div class="btn-stack">
                               <button class="btn btn-green" type="button" data-action="place-publish" style="min-height:60px;font-size:13px">PUBLISH IT</button>
                               <button class="text-btn" type="button" data-action="place-redo">Redo the picks</button>
                           </div>`}
                </div>`;
        }
        return `${head({ title: rerank ? 'RE-RANK IT' : 'FIND ITS SPOT', extra: rerank ? '' : steps(place.live ? 2 : 1) })}
            <div class="admin">${intro}${range}${body}</div>`;
    });

    // ---------- VS picker: rank everything with Swiss-style rounds ----------
    // Each round pairs gifts with similar scores. A win is 1 point, "too close" is half a point each.
    // The final order sorts by points, then by the points of the gifts each one played, then by the shuffled starting order.
    // Progress lives on this device only, to keep the shared bin small.

    const loadSession = () => {
        const s = store.get(SESSION_KEY, null);
        return s && s.v === 1 && Array.isArray(s.seed) && Array.isArray(s.rounds) ? s : null;
    };
    const saveSession = s => store.set(SESSION_KEY, s);
    const tally = s => {
        const n = s.seed.length, score = new Array(n).fill(0), met = new Set(), opps = Array.from({ length: n }, () => []), byes = new Set();
        s.rounds.forEach(r => {
            if (r.bye != null) { score[r.bye] += 0.5; byes.add(r.bye); }
            r.pairs.forEach(([a, b], k) => {
                met.add(`${Math.min(a, b)}:${Math.max(a, b)}`);
                const res = r.res[k];
                if (!res) return;
                opps[a].push(b); opps[b].push(a);
                if (res === 'a') score[a] += 1;
                else if (res === 'b') score[b] += 1;
                else { score[a] += 0.5; score[b] += 0.5; }
            });
        });
        return { score, met, opps, byes };
    };
    const makeRound = s => {
        const { score, met, byes } = tally(s);
        const left = s.seed.map((_, k) => k).sort((a, b) => score[b] - score[a] || a - b);
        let bye = null;
        if (left.length % 2) {
            let k = left.length - 1;
            while (k > 0 && byes.has(left[k])) k--;
            bye = left.splice(k, 1)[0];
        }
        const pairs = [];
        while (left.length) {
            const a = left.shift();
            let j = left.findIndex(b => !met.has(`${Math.min(a, b)}:${Math.max(a, b)}`));
            if (j < 0) j = 0;
            const b = left.splice(j, 1)[0];
            pairs.push(pairs.length % 2 ? [b, a] : [a, b]); // swap sides now and then, so neither card is "the top one"
        }
        s.rounds.push({ pairs, bye, res: '' });
    };
    const sessionState = s => {
        const r = s.rounds[s.rounds.length - 1];
        const done = s.rounds.length >= ROUNDS && r && r.res.length >= r.pairs.length;
        const perRound = Math.floor(s.seed.length / 2);
        const picked = s.rounds.reduce((sum, x) => sum + x.res.length, 0);
        return { done, round: s.rounds.length, match: r ? Math.min(r.res.length + 1, r.pairs.length) : 1, perRound: r ? r.pairs.length : perRound, left: Math.max(0, ROUNDS * perRound - picked) };
    };
    // Advance past finished rounds and past gifts that left the list mid-session
    const settle = s => {
        for (;;) {
            let r = s.rounds[s.rounds.length - 1];
            if (!r || (r.res.length >= r.pairs.length && s.rounds.length < ROUNDS)) { makeRound(s); continue; }
            if (r.res.length >= r.pairs.length) return;
            const [a, b] = r.pairs[r.res.length];
            if (W.isLive(W.items.find(i => i.id === s.seed[a]) || {}) && W.isLive(W.items.find(i => i.id === s.seed[b]) || {})) return;
            r.res += 't';
        }
    };
    const finalOrder = s => {
        const { score, opps } = tally(s);
        const buch = opps.map(list => list.reduce((sum, o) => sum + score[o], 0));
        return s.seed.map((_, k) => k).sort((a, b) => score[b] - score[a] || buch[b] - buch[a] || a - b).map(k => s.seed[k]);
    };
    const rankUi = { last: '', armed: false };

    W.pages['admin-rank'] = guarded(() => {
        const s = loadSession();
        if (!s) {
            const n = W.live.length, picks = ROUNDS * Math.floor(n / 2);
            return `${head({ title: 'FULL RE-RANK', sub: 'Rank every gift from scratch with quick head-to-head picks.' })}
                <div class="admin">
                    <div class="panel" style="display:flex;flex-direction:column;gap:12px;font-size:16px;line-height:1.45">
                        <p><strong>${ROUNDS} rounds, about ${picks} picks</strong> for your ${n} gifts. That's around ${Math.round(picks * 3.5 / 60)} minutes.</p>
                        <p class="muted">Every gift starts even, so your current numbers don't count. Each round pairs gifts with similar scores, so the picks get harder as you go.</p>
                        <p class="muted">Progress saves on this phone after every pick, so you can stop any time. The site keeps its current order until you finish and apply the new one.</p>
                    </div>
                    <button class="btn btn-gold" type="button" data-action="rank-start" style="min-height:60px;font-size:13px"${n < 2 ? ' disabled' : ''}>▶ START FULL RE-RANK</button>
                </div>`;
        }
        settle(s);
        saveSession(s);
        const st = sessionState(s);
        if (st.done) {
            const order = finalOrder(s).filter(id => W.items.some(i => i.id === id));
            const preview = order.slice(0, 10).map((id, k) => {
                const it = W.items.find(i => i.id === id), was = W.ranks.get(id)?.rank;
                return `<div class="neighbor" style="opacity:1"><span class="rank">#${k + 1}</span>${photo(it)}<span class="neighbor-title clamp2">${esc(it.title)}</span>
                    <span class="muted" style="font-size:12px;flex:none">${was ? `was #${was}` : ''}</span></div>`;
            }).join('');
            return `${head({ title: 'RANKING DONE!', sub: 'Here is your new top 10. Nothing changes on the site until you apply it.' })}
                <div class="admin">
                    <div class="top-preview">${preview}</div>
                    <button class="btn btn-green" type="button" data-action="rank-apply" style="min-height:60px;font-size:13px">APPLY THIS ORDER</button>
                    <p class="muted" style="text-align:center;font-size:14px">Then fine-tune anything by hand in Final order.</p>
                    <button class="text-btn is-danger" type="button" data-action="rank-reset">${rankUi.armed ? 'Tap again to throw these picks away' : 'Throw these picks away'}</button>
                </div>`;
        }
        const r = s.rounds[s.rounds.length - 1];
        const [a, b] = r.pairs[r.res.length];
        const A = W.items.find(i => i.id === s.seed[a]), B = W.items.find(i => i.id === s.seed[b]);
        return `${head({
                title: `ROUND ${st.round} OF ${ROUNDS}`,
                extra: `<div class="round-bar" aria-hidden="true">${Array.from({ length: ROUNDS }, (_, k) => `<span class="${k + 1 < st.round ? 'is-done' : k + 1 === st.round ? 'is-now' : ''}"></span>`).join('')}</div>
                    <div class="progress-line"><span>Match ${st.match} of ${st.perRound}</span><span>${st.left} picks left, about ${Math.max(1, Math.round(st.left * 3.5 / 60))} min</span></div>`
            })}
            <div class="admin">
                <div class="vs-wrap">
                    <h2 class="vs-prompt">Which do you want more?</h2>
                    ${vsCard(A, 'P1', 'is-p1', 'rank-a')}
                    <div class="vs-divider" aria-hidden="true"><span>VS</span></div>
                    ${vsCard(B, 'P2', 'is-p2', 'rank-b')}
                    <div class="btn-pair" style="margin-top:6px">
                        <button class="ctl" type="button" data-action="rank-tie">Too close to call</button>
                        <button class="ctl" type="button" data-action="rank-undo"${s.rounds.length > 1 || r.res.length ? '' : ' disabled'}>↶ Undo</button>
                    </div>
                    <p class="last-msg" aria-live="polite">${esc(rankUi.last || 'Tap the gift you want more.')}</p>
                    <a class="btn btn-dark" href="${link('admin/')}" style="font-size:11px">SAVE &amp; QUIT</a>
                    <button class="text-btn is-danger" type="button" data-action="rank-reset">${rankUi.armed ? 'Tap again to start over' : 'Start over'}</button>
                </div>
            </div>`;
    });

    const rankPick = res => {
        const s = loadSession();
        if (!s) return;
        settle(s);
        const r = s.rounds[s.rounds.length - 1];
        if (r.res.length >= r.pairs.length) return;
        const [a, b] = r.pairs[r.res.length];
        const name = k => W.items.find(i => i.id === s.seed[k])?.title.split(' (')[0] || 'that one';
        rankUi.last = res === 't' ? 'Called it a tie. Both get half a point.' : `You picked ${name(res === 'a' ? a : b)} over ${name(res === 'a' ? b : a)}.`;
        rankUi.armed = false;
        r.res += res;
        settle(s);
        saveSession(s);
        sfx('pick');
        W.renderPage();
    };

    // ---------- Final order: fine-tune by hand ----------

    const ord = { ids: null, sel: null, dirty: false, saved: false, query: '', focus: null };
    const syncOrder = () => { ord.ids = W.live.map(x => x.id); ord.dirty = false; };
    const orderRow = (id, k, n) => {
        const it = W.items.find(i => i.id === id);
        const tier = W.tierFor(k + 1, n);
        const open = ord.sel === id;
        const ranges = W.tierRanges(n);
        const t = ranges.find(x => x.l === tier);
        const next = ranges[ranges.indexOf(t) + 1];
        const isCut = k + 1 === t.to && k + 1 < n && next;
        return `<div class="owrap" data-id="${esc(id)}">
                <div class="orow${open ? ' is-open' : ''}">
                    <div class="orow-main">
                        <button class="grip" type="button" data-grip aria-label="Drag to move ${esc(it.title)}">
                            <svg viewBox="0 0 7 11" shape-rendering="crispEdges" aria-hidden="true"><path fill="#6E6696" d="M0 0h2v2h-2zM5 0h2v2h-2zM0 3h2v2h-2zM5 3h2v2h-2zM0 6h2v2h-2zM5 6h2v2h-2zM0 9h2v2h-2zM5 9h2v2h-2z"/></svg>
                        </button>
                        <button class="orow-pick" type="button" data-action="order-pick" aria-expanded="${open}">
                            <span class="rank" data-rank>#${k + 1}</span>${photo(it)}
                            <span class="orow-text"><span class="title clamp2">${esc(it.title)}</span><span class="price">${money(it.price)}</span></span>
                            <span class="badge t-${tier}" data-badge>${tier}</span>
                        </button>
                    </div>
                    ${open ? `<div class="orow-tools">
                        <button class="ctl" type="button" data-action="order-up" aria-label="Move up one"${k === 0 ? ' disabled' : ''}>▲</button>
                        <button class="ctl" type="button" data-action="order-down" aria-label="Move down one"${k === n - 1 ? ' disabled' : ''}>▼</button>
                        <label class="move-to">Move to #<input id="move-to" class="input" type="number" inputmode="numeric" min="1" max="${n}" value="${k + 1}"></label>
                        <button class="go-btn" type="button" data-action="order-go">GO</button>
                    </div>` : ''}
                </div>
                <div class="cut${next && isCut ? ` c-${next.l}` : ''}" data-cut${isCut ? '' : ' hidden'}>${isCut ? `${next.l} · ${next.name.toUpperCase()} STARTS #${next.from}` : ''}</div>
            </div>`;
    };
    const orderList = () => ord.ids.map((id, k) => orderRow(id, k, ord.ids.length)).join('');
    const orderStatus = () => (ord.saved ? 'Saved. The site uses this order now.' : ord.dirty ? 'Unsaved changes' : 'No changes yet');
    const renderOrderList = () => {
        $('olist').innerHTML = orderList();
        $('order-status').textContent = orderStatus();
        $('order-save').disabled = !ord.dirty;
        applyOrderSearch();
    };
    // After a drag step, renumber the rows in place
    const refreshNumbers = () => {
        const n = ord.ids.length, ranges = W.tierRanges(n);
        document.querySelectorAll('#olist .owrap').forEach((wrap, k) => {
            const tier = W.tierFor(k + 1, n), t = ranges.find(x => x.l === tier), next = ranges[ranges.indexOf(t) + 1];
            wrap.querySelector('[data-rank]').textContent = `#${k + 1}`;
            const b = wrap.querySelector('[data-badge]');
            b.textContent = tier;
            b.className = `badge t-${tier}`;
            const cut = wrap.querySelector('[data-cut]'), isCut = k + 1 === t.to && k + 1 < n && next;
            cut.hidden = !isCut;
            cut.className = `cut${isCut ? ` c-${next.l}` : ''}`;
            cut.textContent = isCut ? `${next.l} · ${next.name.toUpperCase()} STARTS #${next.from}` : '';
        });
    };
    const applyOrderSearch = () => {
        const q = ord.query.toLowerCase();
        document.body.classList.toggle('is-filtering', Boolean(q));
        document.querySelectorAll('#olist .owrap').forEach(wrap => {
            const it = W.items.find(i => i.id === wrap.dataset.id);
            wrap.hidden = Boolean(q) && !it.title.toLowerCase().includes(q);
            if (q) wrap.querySelector('[data-cut]').hidden = true;
        });
    };
    const moveTo = (id, index) => {
        const from = ord.ids.indexOf(id);
        const to = Math.max(0, Math.min(ord.ids.length - 1, index));
        if (from < 0 || from === to) return;
        ord.ids.splice(from, 1);
        ord.ids.splice(to, 0, id);
        ord.dirty = true;
        ord.saved = false;
        renderOrderList();
        requestAnimationFrame(() => document.querySelector(`#olist .owrap[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
    };

    W.pages['admin-order'] = guarded(() => {
        if (!ord.ids || !ord.dirty) syncOrder();
        const focus = W.params().get('focus');
        if (focus && ord.focus !== focus && ord.ids.includes(focus)) {
            ord.focus = focus;
            ord.sel = focus;
            requestAnimationFrame(() => document.querySelector(`#olist .owrap[data-id="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'center' }));
        }
        const wait = waiting();
        return `${head({ title: 'FINAL ORDER', sub: 'Tap a gift to move it, or drag the grip. Letters update on their own.' })}
            <div class="admin">
                ${wait.length ? `<a class="banner" href="${link('admin/place/', { id: wait[0].id })}"><span class="banner-title">NEW! ${wait.length} GIFT${wait.length === 1 ? '' : 'S'} NEED${wait.length === 1 ? 'S' : ''} A SPOT ▶</span></a>` : ''}
                <div class="field-row"><label class="field-label" for="order-search">FIND</label>
                    <input id="order-search" class="input" type="search" placeholder="Search gifts" autocomplete="off" data-input="order-search" value="${esc(ord.query)}"></div>
                <div class="olist" id="olist">${orderList()}</div>
                ${ord.ids.length ? '' : W.emptyBox('Nothing is ranked yet.')}
            </div>
            <footer class="order-foot">
                <span id="order-status" aria-live="polite">${orderStatus()}</span>
                <button class="btn btn-green" type="button" id="order-save" data-action="order-save"${ord.dirty ? '' : ' disabled'}>SAVE ORDER</button>
            </footer>`;
    }, '');

    // Drag the grip to move a row. Rows swap as the pointer passes a neighbour's middle.
    let drag = null;
    const visibleSibling = (el, dir) => {
        let s = dir < 0 ? el.previousElementSibling : el.nextElementSibling;
        while (s && s.hidden) s = dir < 0 ? s.previousElementSibling : s.nextElementSibling;
        return s;
    };
    const middle = el => { const r = el.querySelector('.orow').getBoundingClientRect(); return r.top + r.height / 2; };
    const dragStep = () => {
        if (!drag) return;
        let moved = false;
        for (let guard = 0; guard < 200; guard++) {
            const prev = visibleSibling(drag.wrap, -1), next = visibleSibling(drag.wrap, 1);
            if (prev && drag.y < middle(prev)) { prev.before(drag.wrap); moved = true; }
            else if (next && drag.y > middle(next)) { next.after(drag.wrap); moved = true; }
            else break;
        }
        if (moved) {
            ord.ids = [...document.querySelectorAll('#olist .owrap')].map(w => w.dataset.id);
            refreshNumbers();
        }
    };
    const dragLoop = () => {
        if (!drag) return;
        const edge = 90, bottom = innerHeight - 140;
        if (drag.y < edge) { scrollBy(0, -Math.ceil((edge - drag.y) / 6)); dragStep(); }
        else if (drag.y > bottom) { scrollBy(0, Math.ceil((drag.y - bottom) / 6)); dragStep(); }
        requestAnimationFrame(dragLoop);
    };
    const bindDrag = () => {
        document.addEventListener('pointerdown', e => {
            const grip = e.target.closest('[data-grip]');
            if (!grip || ord.query) return;
            e.preventDefault();
            const wrap = grip.closest('.owrap');
            drag = { wrap, y: e.clientY, start: ord.ids.join('|') };
            try { grip.setPointerCapture(e.pointerId); } catch {}
            wrap.querySelector('.orow').classList.add('is-dragging');
            document.body.classList.add('is-dragging');
            requestAnimationFrame(dragLoop);
        });
        document.addEventListener('pointermove', e => { if (drag) { drag.y = e.clientY; dragStep(); } });
        const end = () => {
            if (!drag) return;
            const changed = ord.ids.join('|') !== drag.start;
            drag.wrap.querySelector('.orow').classList.remove('is-dragging');
            document.body.classList.remove('is-dragging');
            drag = null;
            if (changed) { ord.dirty = true; ord.saved = false; sfx('pick'); }
            renderOrderList();
        };
        document.addEventListener('pointerup', end);
        document.addEventListener('pointercancel', end);
        window.addEventListener('beforeunload', e => { if (W.PAGE === 'admin-order' && ord.dirty) { e.preventDefault(); e.returnValue = ''; } });
    };

    // ---------- Forms ----------

    Object.assign(W.forms, {
        login: async () => {
            const entered = $('admin-pass').value.trim();
            let ok = false;
            try { ok = Boolean(entered) && await W.checkPass(entered); } catch {
                return toast(window.isSecureContext ? "Can't check the password right now. Try again once you're online." : 'Admin login needs an https:// connection.');
            }
            if (!ok) { $('admin-error').hidden = false; return; }
            admin = true;
            store.set('wishlist-admin', true);
            sfx('unlock');
            W.renderPage();
        },
        'save-gift': async (form, e) => {
            const fd = new FormData(form), id = form.dataset.id, go_ = e.submitter?.value || 'save';
            const text = k => String(fd.get(k) ?? '').trim();
            const error = msg => { const el = $('g-error'); el.textContent = msg; el.hidden = false; el.scrollIntoView({ block: 'center' }); };
            const title = text('title');
            if (!title) return error('Give the gift a name first.');
            const url = text('url'), image = text('image');
            if (url && !W.safeUrl(url)) return error('The product link needs to start with https://');
            if (image && !W.safeUrl(image)) return error('The photo link needs to start with https://');
            let project = text('project');
            const newArea = project === '__new' ? text('newArea') : '';
            if (project === '__new' && !newArea) return error('Name the new area, or pick one from the list.');
            const fields = {
                title, url, image, price: W.toPrice(fd.get('price')), vendor: text('vendor') || storeName(url),
                why: text('why'), notes: text('notes')
            };
            const kind = text('kind');
            const btns = form.querySelectorAll('[type="submit"]');
            btns.forEach(b => { b.disabled = true; });
            try {
                let savedId = id, gone = false;
                await mutate(rec => {
                    if (newArea) {
                        const existing = rec.projects.find(p => p.name.toLowerCase() === newArea.toLowerCase());
                        project = existing ? existing.id : W.uniqueId(W.slug(newArea), new Set(rec.projects.map(p => p.id)));
                        if (!existing) rec.projects.push({ id: project, name: newArea, description: '', icon: '📦', color: '#f97316' });
                    }
                    let it;
                    if (!id) {
                        // New gifts have no rank yet, so visitors won't see them until they're placed
                        savedId = W.uniqueId(W.slug(title), new Set(rec.items.map(i => i.id)));
                        it = { id: savedId };
                        rec.items.push(it);
                    } else {
                        it = rec.items.find(i => i.id === id);
                        if (!it) { gone = true; return false; }
                    }
                    Object.assign(it, fields, { project });
                    if (kind) it.kind = kind; else delete it.kind;
                    if (id) {
                        if (fd.get('outOfStock') === '1') it.outOfStock = true; else delete it.outOfStock;
                        const wantBought = fd.get('purchased') === '1';
                        if (wantBought && !it.purchased) {
                            const visible = W.liveOf(rec.items), at = visible.indexOf(it);
                            if (at >= 0) { it.boughtRank = at + 1; it.boughtTier = W.tierFor(at + 1, visible.length); }
                            it.purchased = true;
                            it.purchasedAt = now();
                        } else if (!wantBought) it.purchased = false;
                    }
                });
                if (gone) { flash('That gift was deleted somewhere else.'); return go('admin/'); }
                if (!id && go_ === 'place') return go('admin/place/', { id: savedId });
                flash(id ? 'Changes saved' : 'Saved to "Needs a spot". Visitors can\'t see it yet.');
                go('admin/');
            } catch {
                btns.forEach(b => { b.disabled = false; });
                toast(W.SAVE_FAIL);
            }
        },
        'save-area': async form => {
            const fd = new FormData(form), id = form.dataset.id;
            const name = String(fd.get('name') ?? '').trim(), description = String(fd.get('description') ?? '').trim();
            if (!name) return toast('Give the area a name first.');
            try {
                await mutate(rec => {
                    if (!id) { rec.projects.push({ id: W.uniqueId(W.slug(name), new Set(rec.projects.map(p => p.id))), name, description, icon: '📦', color: '#f97316' }); return; }
                    const p = rec.projects.find(x => x.id === id);
                    if (!p) return false;
                    Object.assign(p, { name, description });
                });
                toast(id ? 'Area saved' : 'Area added');
                W.renderPage();
            } catch { toast(W.SAVE_FAIL); }
        },
        'change-pass': async () => {
            const pass = $('new-pass').value.trim();
            if (pass.length < 6) return toast('Use at least 6 characters.');
            let auth;
            try { auth = await W.makeAuth(pass); } catch { return toast('Admin login needs an https:// connection.'); }
            try { await mutate(W.setAuth(auth)); toast('Password changed'); $('new-pass').value = ''; } catch { toast(W.SAVE_FAIL); }
        }
    });

    // ---------- Actions ----------

    const armed = new Set();
    Object.assign(W.actions, {
        logout: () => { admin = false; store.del('wishlist-admin'); go(''); },
        'inv-filter': el => { inv.filter = el.dataset.filter; renderInventoryList(); },
        'del-area': async el => {
            const p = W.projects.find(x => x.id === el.dataset.id);
            if (!p) return;
            if (!armed.has(p.id)) { armed.add(p.id); el.textContent = 'Tap again to delete'; return; }
            armed.delete(p.id);
            try {
                await mutate(rec => {
                    rec.items.forEach(i => { if (i.project === p.id) i.project = ''; });
                    rec.projects = rec.projects.filter(x => x.id !== p.id);
                });
                toast('Area deleted. Its gifts are now in "Other gifts".');
                W.renderPage();
            } catch { toast(W.SAVE_FAIL); }
        },
        kind: el => {
            $('g-kind').value = el.dataset.kind;
            el.parentElement.querySelectorAll('.toggle').forEach(b => b.setAttribute('aria-pressed', String(b === el)));
        },
        'toggle-out': el => {
            const on = el.getAttribute('aria-checked') !== 'true';
            el.setAttribute('aria-checked', String(on));
            $('g-out').value = on ? '1' : '';
        },
        'toggle-bought': el => {
            const on = $('g-bought').value !== '1';
            $('g-bought').value = on ? '1' : '';
            el.textContent = on ? 'Bought. Tap to undo the purchase' : 'Mark as bought';
            el.style.boxShadow = `inset 0 0 0 2px ${on ? 'var(--green)' : 'var(--line)'}`;
        },
        'del-gift': () => { $('del-box').hidden = false; $('del-box').scrollIntoView({ block: 'center', behavior: 'smooth' }); },
        'del-cancel': () => { $('del-box').hidden = true; },
        'del-confirm': async el => {
            el.disabled = true;
            try {
                await mutate(rec => { rec.items = rec.items.filter(i => i.id !== el.dataset.id); });
                flash('Gift deleted');
                go('admin/');
            } catch { el.disabled = false; toast(W.SAVE_FAIL); }
        },

        'place-new': () => { place.history.push('new'); sfx('pick'); W.renderPage(); },
        'place-old': () => { place.history.push('old'); sfx('pick'); W.renderPage(); },
        'place-tie': () => { place.history.push('tie'); sfx('pick'); W.renderPage(); },
        'place-undo': () => { place.history.pop(); W.renderPage(); },
        'place-redo': () => { place.history = []; W.renderPage(); },
        'place-publish': async el => {
            const id = place.id, ladder = ladderFor(id);
            const { lo } = replay(ladder, place.history);
            const aboveId = ladder[lo - 1]?.id, belowId = ladder[lo]?.id;
            el.disabled = true;
            try {
                await mutate(rec => {
                    const it = rec.items.find(i => i.id === id);
                    if (!it) return false;
                    const full = rec.items.filter(W.isRanked).sort(W.byPos).filter(x => x !== it);
                    let at = belowId ? full.findIndex(x => x.id === belowId) : -1;
                    if (at < 0 && aboveId) { at = full.findIndex(x => x.id === aboveId); if (at >= 0) at += 1; }
                    if (at < 0) at = belowId ? 0 : full.length;
                    full.splice(at, 0, it);
                    full.forEach((x, k) => { x.pos = k + 1; });
                });
                place.live = true;
                sfx('unlock');
                W.renderPage();
            } catch { el.disabled = false; toast(W.SAVE_FAIL); }
        },

        'rank-start': () => {
            // Shuffle, so every gift starts even and the old order doesn't decide first-round pairs or ties
            const seed = W.live.map(x => x.id);
            for (let k = seed.length - 1; k > 0; k--) {
                const j = Math.floor(Math.random() * (k + 1));
                [seed[k], seed[j]] = [seed[j], seed[k]];
            }
            const s = { v: 1, started: now(), seed, rounds: [] };
            settle(s);
            if (!saveSession(s)) toast("This browser won't save progress, so finish in one go.");
            rankUi.last = '';
            W.renderPage();
        },
        'rank-a': () => rankPick('a'),
        'rank-b': () => rankPick('b'),
        'rank-tie': () => rankPick('t'),
        'rank-undo': () => {
            const s = loadSession();
            if (!s) return;
            let r = s.rounds[s.rounds.length - 1];
            if (!r.res.length && s.rounds.length > 1) { s.rounds.pop(); r = s.rounds[s.rounds.length - 1]; }
            r.res = r.res.slice(0, -1);
            saveSession(s);
            rankUi.last = 'Took back the last pick.';
            W.renderPage();
        },
        'rank-reset': () => {
            if (!rankUi.armed) { rankUi.armed = true; W.renderPage(); return; }
            rankUi.armed = false;
            store.del(SESSION_KEY);
            rankUi.last = '';
            W.renderPage();
        },
        'rank-apply': async el => {
            const s = loadSession();
            if (!s) return;
            el.disabled = true;
            try {
                const order = finalOrder(s);
                await mutate(rec => { mergeOrder(rec, order); rec.rankedAt = now(); });
                store.del(SESSION_KEY);
                flash('New order applied. Fine-tune anything here.');
                go('admin/order/');
            } catch { el.disabled = false; toast(W.SAVE_FAIL); }
        },

        'order-pick': el => { const id = el.closest('.owrap').dataset.id; ord.sel = ord.sel === id ? null : id; renderOrderList(); },
        'order-up': el => { const id = el.closest('.owrap').dataset.id; moveTo(id, ord.ids.indexOf(id) - 1); },
        'order-down': el => { const id = el.closest('.owrap').dataset.id; moveTo(id, ord.ids.indexOf(id) + 1); },
        'order-go': el => {
            const id = el.closest('.owrap').dataset.id, n = parseInt($('move-to').value, 10);
            if (Number.isFinite(n)) moveTo(id, n - 1);
        },
        'order-save': async el => {
            el.disabled = true;
            try {
                await mutate(rec => mergeOrder(rec, ord.ids));
                syncOrder();
                ord.saved = true;
                sfx('unlock');
                renderOrderList();
            } catch { el.disabled = false; toast(W.SAVE_FAIL); }
        }
    });

    Object.assign(W.changes, {
        'g-area': el => {
            const isNew = el.value === '__new';
            $('g-new-area').hidden = !isNew;
            if (isNew) $('g-new-area').focus();
        }
    });

    Object.assign(W.inputs, {
        'inv-search': el => { inv.query = el.value.trim(); renderInventoryList(); },
        'order-search': el => { ord.query = el.value.trim(); applyOrderSearch(); if (!ord.query) refreshNumbers(); },
        count: el => {
            const c = $(el.dataset.counter), len = el.value.length, max = Number(el.dataset.max);
            c.textContent = `${len}/${max}`;
            c.classList.toggle('is-over', len > max);
            const pv = el.dataset.preview && $(el.dataset.preview);
            if (pv) pv.textContent = el.value || (el.dataset.preview === 'pv-title' ? 'Gift name' : '');
        },
        price: el => {
            const pv = $('pv-price');
            if (pv) pv.textContent = el.value === '' ? '$?' : money(W.toPrice(el.value));
            const note = $('g-price-note');
            if (note && el.dataset.orig !== '') note.hidden = W.toPrice(el.value) === W.toPrice(el.dataset.orig);
        },
        'g-url': el => {
            const vendor = $('g-vendor'), name = storeName(el.value.trim());
            if (vendor.dataset.auto === '1' || !vendor.value) { vendor.value = name; vendor.dataset.auto = '1'; }
            $('g-store-hint').textContent = name ? `Store: ${vendor.value || name}` : 'Paste a link and the store fills in';
        },
        vendor: el => { el.dataset.auto = el.value ? '' : '1'; },
        image: el => {
            const html = photo({ image: el.value.trim() });
            $('g-photo').innerHTML = html;
            if ($('pv-img')) $('pv-img').innerHTML = html;
        }
    });
    // Keyboard shortcuts on the VS screens: up/down arrows pick, T is a tie, Z undoes
    document.addEventListener('keydown', e => {
        if (!admin || e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return;
        const map = W.PAGE === 'admin-rank'
            ? { ArrowUp: 'rank-a', ArrowDown: 'rank-b', t: 'rank-tie', z: 'rank-undo' }
            : W.PAGE === 'admin-place' ? { ArrowUp: 'place-new', ArrowDown: 'place-old', t: 'place-tie', z: 'place-undo' } : {};
        const action = map[e.key];
        const btn = action && document.querySelector(`[data-action="${action}"]:not(:disabled)`);
        if (btn) { e.preventDefault(); btn.click(); }
    });

    bindDrag();
})();
