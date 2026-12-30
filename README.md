# Josh's Wishlist

A fast, dependency-free wishlist web app styled like a retro arcade game. Visitors start with one question, how do they want to browse, and pick one of four paths through the same list. Every gift has a numbered rank, a letter tier, a price and a one-line reason I want it, and anyone can mark a gift as bought so nobody buys the same thing twice.

**Live site:** https://testler.github.io/Wish-list/

## Features

- **Choose your path.** The home page asks one question and offers four ways in, each at its own URL:
  - **Order by most wanted** (`/top/`): every gift from #1 down, grouped under S, A, B and C headers that stay pinned while scrolling.
  - **Order by area of interest** (`/hobbies/`): one tile per hobby or project. Open one to see its gifts in rank order.
  - **Best bang for the buck** (`/value/`): gifts sorted by a "power" score that rewards a high rank and a low price.
  - **Help me choose with a quiz** (`/quiz/`): three tap-only questions written like a text adventure (budget, hobby, useful or fun) that end with three ranked suggestions.
- **Sale prices.** When a store lowers a price, the gift shows the percent off and a price bar: the full bar is the usual price, and a pink piece breaks off the end to show the saving, to scale. A sale path to `/deals/` appears on the home page, hobbies with a sale are marked, and the power score shows how much of it comes from the sale. A price checker on a home computer looks up each gift about once a day.
- **Numbered ranks with fair letters.** Each gift has a position. The letters split whatever is left into four equal quarters (S Dream gift, A Really want, B Would like, C Nice to have), so tiers stay balanced as gifts are added and bought.
- **Filters everywhere.** Price-range buttons on the browsing views, plus an area picker, all kept in the URL, so "everything under $20 in Garden" or a single gift can be shared as a link.
- **Purchase tracking that handles more than one shopper.** Marking a gift as bought takes a confirmation and hides it from every view. A shopper who taps it by mistake can undo it right away. If two people go for the same gift, the second one is told it's taken.
- **Already bought page** (`/bought/`) behind a "spoiler zone" screen, listing what's been claimed, when, and where it used to rank.
- **Admin at its own URLs** (`/admin/…`), behind a password, built for a phone:
  - **Inventory:** search, filters (needs a spot, needs a fix, out of stock, bought), area management and password change.
  - **Add a gift:** a form with a live preview of how visitors will see it. The store name fills in from the link.
  - **Find its spot:** a new gift is hidden until it's placed. Placing it is a binary search run as "which do you want more?" picks, so 170 gifts take about 8 taps. The result shows the neighbours and any gift that changes letter.
  - **Full re-rank:** ranks the whole list from scratch with five Swiss-style rounds of head-to-head picks, then shows the new top 10 before anything changes. Until the first one is applied, the inventory flags the ranks as a rough guess.
  - **Final order:** drag rows by the grip, or move a gift up, down, or to a typed number, with the letter cut-off lines drawn in the list.
  - **Edit a gift:** re-rank, out of stock (hidden but keeps its spot), mark as bought or undo, and delete with a confirmation.
- **"Needs a fix" checks:** the inventory loads every photo and flags broken or missing photos, missing links and missing prices.
- **Built for phones and for family who aren't techy:** big one-gift-per-row cards on phones, two columns on desktop, a bottom sheet for gift details that the phone's back button closes, and tap targets of at least 44 px.
- **Offline fallback:** if the data service can't be reached, the last copy the browser saw is shown, read-only.
- **Original 8-bit sound effects** made with the Web Audio API, so the site ships no audio files.

## Tech stack

| Layer | Choice |
|---|---|
| UI | Vanilla HTML, CSS, JavaScript (ES2020+), with no framework and no build step; native `<dialog>`, Popover API and Pointer Events |
| Type | Press Start 2P (headings), VT323 (quiz narration) and Atkinson Hyperlegible Next (everything else), from Google Fonts |
| Data | [JSONBin.io](https://jsonbin.io), a hosted JSON document used as a small database |
| Hosting | GitHub Pages, deployed by GitHub Actions on every push to `main` |

## Architecture

Each URL is a small HTML shell (`top/index.html`, `admin/rank/index.html` and so on) that names its page with `<body data-page="…">` and loads the shared scripts. `app.js` holds the data layer and the visitor pages, and `admin.js` adds the admin pages on admin URLs only.

```
JSONBin (one JSON document)
   │  GET /latest           PUT
   ▼                         ▲
normalize()  ──►  state  ──► mutate(fn): re-fetch → apply fn → normalize → write
   │                │
   │                ▼
   │      ranks (live gifts by pos → #1..n, letters by quarter)
   │                │
   │                ▼
   │      pages[data-page]() ──► template strings, every value escaped
   ▼                ▲
localStorage     delegated click / change / input / submit listeners (data-action="…")
(offline copy)
```

### Design decisions

- **Rank is a position, the letter is derived.** Each ranked gift stores a `pos`. Visible rank numbers and letters are computed from the gifts that are still available, so buying the #1 gift moves everyone up and the quarters re-balance with no stored letters to fix.
- **Read-modify-write on every save.** Visitors can keep a tab open for days, so writing the tab's in-memory copy would undo everything changed since it loaded. Instead, `mutate()` fetches the latest document, applies one small change to it, and writes the result back. Writes are queued so a double tap can't race itself. Reorders are merged back into the fresh copy by slot, so a purchase made mid-edit isn't lost.
- **Self-healing data.** The JSON is sometimes edited by hand, so everything passes through `normalize()`: unsafe or duplicate IDs are turned into clean slugs, prices like `"$24.99"` become numbers, rank gaps close up, and gifts that point at a missing area get a placeholder. The first run after this redesign seeds positions from the old letter tiers.
- **Small on purpose.** JSONBin's free plan caps a document at 100 KB, so flags are stored only when true, the ranking session lives on the admin's device rather than in the shared document, and the whole list (about 170 gifts) sits near 80 KB.
- **Ranking with fewer taps.** A full pairwise sort of 170 gifts takes about 1,000 comparisons. Five Swiss rounds (about 425 picks) get close. Every gift starts even in a shuffled order, ties are broken by opponents' scores, and the drag-to-reorder screen handles the rest. Placing one new gift is a binary search, about 8 picks.
- **Store prices stay separate.** The price checker writes to its own JSONBin document and the site only reads it, so it can't race with a purchase or change the list. A price is ignored when it is more than 48 hours old or the gift's link has changed, and the gift falls back to its normal price.
- **Safe rendering.** Views are template strings, and every value from the data store goes through `esc()` before it reaches the DOM. Links and images must use `http(s)` URLs, so a `javascript:` URL in the data can't run.
- **Hashed admin password.** The password is stored as a salted PBKDF2-SHA-256 hash (Web Crypto API), never as plain text.
- **No build step.** The site is plain files, so it can be opened, read and deployed as-is.

### Known trade-offs

The JSONBin access key ships to the browser, which is unavoidable for a purely static site. A determined visitor could use it to edit the data directly. For a personal gift list that risk is acceptable, and JSONBin keeps version history for recovery. The upgrade path is a small serverless proxy (for example, a Cloudflare Worker) that holds the key and accepts only narrow operations like "mark gift X bought".

## Data model

The whole wishlist is one JSON document:

```json
{
  "items": [
    {
      "id": "flir-one-gen-3",
      "title": "FLIR ONE Gen 3 Thermal Camera for iPhone",
      "price": 204,
      "project": "home-improvement",
      "pos": 5,
      "vendor": "Amazon",
      "image": "https://…",
      "url": "https://…",
      "why": "Find every draft and leak in our 1970s house.",
      "notes": "iPhone version.",
      "kind": "useful"
    }
  ],
  "projects": [
    {
      "id": "home-improvement",
      "name": "Home Improvement",
      "description": "House upgrades, tools, and lighting."
    }
  ],
  "auth": { "salt": "…", "iterations": 100000, "hash": "…" }
}
```

| Field | Meaning |
|---|---|
| `pos` | Position in the ranked list. A gift without one "needs a spot" and is hidden from visitors. |
| `kind` | `useful` or `fun`, used by the quiz. Gifts without one match either answer. |
| `purchased`, `purchasedAt`, `boughtRank`, `boughtTier` | Set when someone marks the gift as bought. |
| `outOfStock` | Hidden from visitors, but keeps its `pos` so it returns to the same place. |
| `rankedAt` | Top-level timestamp of the last full re-rank. Until it exists, the inventory says the ranks are only a rough guess. |
| `rank` | Legacy letter, kept in step with `pos` so an older copy of the site still shows sensible tiers. |

Flags are only stored when true. Fields the app doesn't recognise are kept as they are.

## Running locally

Any static file server works. Serve from `localhost` because browsers only allow the Web Crypto API (used for admin login) in secure contexts.

```bash
python3 -m http.server 8000
# or
npx serve .
```

Then open http://localhost:8000.

## Deployment

Pushing to `main` runs [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml), which:

1. checks `app.js` and `admin.js` for syntax errors,
2. checks that every local file each page references exists,
3. publishes the site files to GitHub Pages.

If either check fails, the live site is left unchanged.

## Project structure

```
├── index.html                  The opening question
├── top/ hobbies/ value/ quiz/  The four views
├── deals/                      Gifts on sale right now
├── bought/                     Already bought (behind a spoiler screen)
├── admin/                      Inventory, plus gift/, place/, rank/ and order/
├── 404.html                    Self-contained "page not found" screen
├── app.js                      Data layer, ranks, visitor pages, gift sheet, events
├── admin.js                    Admin pages: add/edit, placing, VS ranking, drag-to-order
├── style.css                   Design tokens and every screen's styles
└── .github/workflows/deploy.yml
```

## Roadmap

- "New season" reset for purchased items
- Automated link checking
- Optional serverless proxy for writes

## License

MIT
