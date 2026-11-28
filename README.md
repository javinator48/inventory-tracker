# Inventory Tracker

A self-hosted web app for keeping track of everything you own, what you're selling, what you've sold, and what it's all worth. Add items by scanning a barcode, snapping a photo, or typing them in. An AI assistant, powered by Claude, can answer questions about your stuff.

**Pitch deck:** [the initial design and pitch](https://docs.google.com/presentation/d/1sWD1LqNrcgayIe4fzixb32bBf7VCoue6eGM6s2TjCuQ/edit), presented live at a USC startup incubator event.

<p align="center">
  <img src="docs/screenshots/mobile-inventory.png" width="24%" alt="Inventory grid on mobile" />
  <img src="docs/screenshots/mobile-item.png" width="24%" alt="Item details on mobile" />
  <img src="docs/screenshots/mobile-add.png" width="24%" alt="Add item options on mobile" />
  <img src="docs/screenshots/mobile-chat.png" width="24%" alt="Inventory assistant chat on mobile" />
</p>

![Inventory grid on desktop](docs/screenshots/desktop-inventory.png)

## Features

- **Owned, For sale, Sold, Wishlist and Let go tabs**, with search, a category filter and a joy filter, sorted by recently updated, date added, price or name. Pick a category to filter deeper by subcategory, e.g. Collectibles → Watches or Fountain pens. Move an item from Owned to For sale to Sold, recording its asking price and then its sale price, date and platform. Sell some units of an item and keep the rest.
- **What you paid, at a glance:** cards on the Owned tab show what you paid. Items without a purchase price show their estimated value, marked "est.".
- **Work time:** see every price as the years, workdays, hours and minutes of work it costs you, from your yearly income and hours. Count from your pay before tax, or from take-home pay with a tax rate you type in or one Claude estimates for where you live. See the [example below](#work-time-an-example).
- **Let go:** when you donate, give away or throw something out, log how and why, and what you learned. "Before you buy" reads the log to flag repeat mistakes.
- **Before you buy:** check a possible purchase against everything you own, using ideas from Marie Kondo's KonMari method. See the [example below](#before-you-buy-an-example).
- **Try it on:** add photos or names of clothes you're thinking of buying. Claude pairs them with clothes you own, points out near-duplicates, and (with a Gemini API key) shows an image of you wearing each outfit, made from a saved photo of you. The chat assistant does the same when you attach photos.
- **My sizes:** save your body measurements once (in or cm). When you check clothes or shoes in **Before you buy** (paste the product link) or ask the assistant, Claude reads the seller's size chart and picks the size that fits you, with your measurements next to the chart's. Measurements stay in your database and are only sent to Claude for a size check. See [Buying clothes that fit](#buying-clothes-that-fit).
- **Sell it everywhere:** tap **Sell this** on an item. Claude checks what it has recently sold for, picks a price, and writes a listing for eBay, Facebook Marketplace and Depop from your photos and details. With eBay connected (see [Selling on eBay](#selling-on-ebay)), **Post to eBay** puts it live in about a minute: it uploads the photos, picks the category, and fills in the item specifics and condition. Facebook Marketplace and Depop don't let apps post for you, so the app gets each listing ready to paste: copy buttons, **Save photos**, and a link to the platform's create-listing page. When it sells anywhere, **Mark sold** ends the eBay listing (or lowers its quantity) and reminds you to take down the others. Sales on eBay are spotted automatically. See [Selling your things](#selling-your-things).
- **Joy journal:** a dated log on each item of the moments it brought you joy and what you love or dislike about it, filterable by kind. The assistant can write entries for you, and the "Before you buy" check reads them. See [Joy journal](#joy-journal).
- **Does it spark joy?** Rate what you own as sparking joy, neutral, or not. The ratings feed the "Before you buy" check, and the Stats tab lists items you might let go.
- **Barcode scanning** with the phone camera. Lookups use [UPCitemdb](https://www.upcitemdb.com/) for the name, description, MSRP and images. If a barcode isn't there, the app falls back to a Claude web search.
- **Snap a photo and identify:** Claude recognizes the product, then searches the web for its MSRP, typical used price, and product images.
- **Photos** from the camera, from a file, or from the web. Web images are downloaded and stored locally, and the app only offers image links it has checked will load.
- **Professional photos:** tap ✨ on a photo to make a clean product shot. **Remove background** cuts your exact photo out and puts it on a white or grey backdrop. It runs on your computer with [BiRefNet](https://huggingface.co/onnx-community/BiRefNet_lite-ONNX), so nothing is redrawn. **AI studio photo** (with a Gemini API key) redraws it with studio lighting on a white, grey or lifestyle backdrop; it looks more polished, but small details like printed text can change. Either way, the original photo is kept.
- **Value estimates:** one tap asks Claude to check recent sold listings and estimate what an item would sell for today, with a price range and sources.
- **Stats:**
  - total estimated value, value listed for sale, and cost basis;
  - unrealized gain, and realized profit on sold items;
  - value by category and the most valuable items.
- **Inventory assistant:** a streaming chat panel docked at the bottom. It can search your inventory and the web, for questions like *"what should I sell next?"* or *"I'm thinking of buying a new watch"*. It can also add items with photos, and suggest edits that you confirm with an **Apply** button.
- **Installable on your phone** ("Add to Home Screen"), with a layout designed for phones first and a dark mode.
- **Optional password protection** for when the app is reachable from other devices.

![Stats on desktop](docs/screenshots/desktop-stats.png)

## Before you buy: an example

The goal is for everything you bring home to be something you'll love, not a near-copy of something you already have. Tap **Before you buy**, then type a name, scan a barcode, or snap a photo. Claude compares the item with your inventory and gives you:

- a verdict: **Go for it**, **Wait a little**, or **You're covered**;
- the things you already own that overlap with it;
- anything you own that doesn't spark joy and that it could replace;
- a few questions to ask yourself.

From there, you can put it on your **wishlist** with a cooling-off period of 3 days, 1 week or 1 month. Wishlist items don't count toward your totals, and each one keeps its verdict. When the wait is over, tap **Bought it** or **Let it go**.

In this example, the sample inventory includes a Fujifilm X100V marked ✨ *sparks joy*, and the check is for a **Fujifilm X-T50 with the 15-45mm kit lens, for $1,099**:

<p align="center">
  <img src="docs/screenshots/mobile-before-you-buy.png" width="36%" alt="Before you buy verdict: Wait a little, with the Fujifilm X100V listed as something you already own" />
  <img src="docs/screenshots/mobile-before-you-buy-questions.png" width="36%" alt="Reflection questions for the Fujifilm X-T50" />
</p>

> **Wait a little.** You already own a Fujifilm you love. Be sure this one adds something it can't do.
>
> **You already own:** Fujifilm X100V ✨ (*similar*: the same everyday-camera role; the difference is a fixed lens versus interchangeable ones)
>
> **Ask yourself:**
> - Which photos have I actually missed because the X100V's fixed 23mm couldn't get them?
> - If I had both, which one would I grab on the way out the door, honestly?
> - Am I drawn to the X-T50 itself, or to the idea of owning more lenses someday?
> - Would renting or borrowing a zoom for a weekend tell me what I need to know before spending $1,099?

The same check runs in the chat. Tell the assistant *"I'm thinking of buying…"*, and it can add the item to your wishlist for you. The guidance paraphrases Marie Kondo's *The Life-Changing Magic of Tidying Up* (see `lib/ai/konmari.ts`). Verdicts are written by Claude and vary from run to run.

## Try it on: an example

Thinking of buying clothes? Tap **Try it on**, add photos or names of the pieces, and Claude pairs them with clothes you already own, using their photos too. It also flags anything that nearly duplicates what's in your wardrobe. Tap **See it on me** and [Gemini](https://aistudio.google.com/apikey) draws your saved photo wearing that outfit. This part needs a `GEMINI_API_KEY`; the pairings work without one.

In this example, the pieces being considered are an **olive field jacket** and **brown suede Chelsea boots**, both added as photos. The sample wardrobe already includes dark jeans, a white oxford shirt, a grey merino sweater, navy chinos, white sneakers and an olive M-65 field jacket rated *neutral*. Claude suggested four outfits. It also pointed out that the new jacket is a near-copy of the M-65, and suggested deciding whether that one still sparks joy before buying another.

<p align="center">
  <img src="docs/screenshots/mobile-try-on-ideas.png" width="36%" alt="Outfit ideas: advice, and a warning that the new jacket nearly duplicates an owned M-65" />
  <img src="docs/screenshots/mobile-try-on.png" width="36%" alt="The Field jacket layer-up outfit, with its try-on image" />
</p>

The try-on for the *Field jacket layer-up* outfit (the new jacket and boots with the owned grey merino sweater and dark jeans). The inputs are the photo of the person and the photos of each piece; the result is on the right:

<p align="center">
  <img src="docs/screenshots/try-on-model.jpg" width="23%" alt="Input photo: a fictional model in a white t-shirt and grey trousers" />
  <img src="docs/screenshots/try-on-jacket.jpg" width="23%" alt="Photo of the olive field jacket being considered" />
  <img src="docs/screenshots/try-on-boots.jpg" width="23%" alt="Photo of the brown suede Chelsea boots being considered" />
  <img src="docs/screenshots/try-on-result.jpg" width="23%" alt="Try-on result: the same model wearing the field jacket over the grey merino sweater, with dark jeans and brown suede Chelsea boots" />
</p>

The person in the photo is **fictional**: they were generated with Gemini for this example, so no real person's likeness is used. The boots and the sample wardrobe's product photos were generated with Gemini too. In the app, you use a photo of yourself. It's stored locally and only sent to Gemini when you ask to see an outfit on you.

## Work time: an example

Open ⏱ **Work time** next to **Add item**, enter your yearly income and hours, and every price also shows how long you'd work to pay for it. A "year" is a full year of your work and a "day" is one workday (a fifth of your hours per week), so a price equal to your yearly pay reads **1y**.

In this example, the income is $62,400 a year at 40 hours a week, counted as take-home pay in Los Angeles. Claude looked up the 2026 federal, California and payroll taxes, which come to 20.4%, leaving $23.88 an hour. The automatic pilot watch that cost $1,150 took **6 days and 9 minutes** of work, and a $6,995 Leica Q3 would take **36 days, 4 hours and 55 minutes**:

<p align="center">
  <img src="docs/screenshots/mobile-time-worked.png" width="24%" alt="Owned items sorted by price, high to low, each showing what was paid and the time worked to pay for it" />
  <img src="docs/screenshots/mobile-item-time.png" width="24%" alt="Item details: the estimated value and price paid, each with its time worked" />
  <img src="docs/screenshots/mobile-work-time.png" width="24%" alt="Work time settings: take-home pay, with a 2026 tax estimate for Los Angeles broken down into federal, state and payroll taxes" />
  <img src="docs/screenshots/mobile-before-you-buy-time.png" width="24%" alt="Before you buy: a $6,995 camera is 36 days, 4 hours and 55 minutes of work" />
</p>

The tax estimate assumes wages are your only income, the standard deduction and no pre-tax contributions; type your own rate if your pay stub says otherwise. Your income stays in your database, and it's only sent to Claude when you tap **Estimate taxes for my location**.

## Joy journal

"Does it spark joy?" is a snapshot. The joy journal is the story behind it: a dated log on every item of how it actually fits into your life. Open an item, tap **New entry**, and pick a kind:

| Kind | What to write | Example |
|---|---|---|
| ✨ **Joy** | A moment it made you happy | *"Wore it to my sister's wedding and got three compliments."* |
| ❤️ **Love** | What you love about it | *"The bracelet is comfortable all day, even when typing."* |
| 👎 **Dislike** | What bugs you about it | *"Too heavy to wear to the gym."* |

Entries are newest first, and you can change the date to log something that happened earlier. Once an item has more than one kind of entry, chips filter the log by kind.

<p align="center">
  <img src="docs/screenshots/mobile-joy-journal.png" width="36%" alt="The joy journal on an automatic pilot watch: four dated entries (two Joy, one Love, one Dislike) grouped by month, with filter chips for each kind" />
</p>

Over time, the journal shows whether something is still a keeper. It also makes the rest of the app smarter:

- **Before you buy** reads the journal entries of the things you own. A dislike the new item would fix counts in its favour; a near-copy of something you already love counts against it.
- **The assistant** can read an item's journal and write entries for you: tell it *"I took the X100V hiking today and loved it"* and it logs a Joy entry on the right item.
- **Letting go** uses the same journal with three other kinds: 🕊️ **Why** you let it go, 🙏 **Thanks** for what it gave you, and 💡 **Lesson** about what to buy next time. Before you buy reads these too, so it can warn you before you repeat a mistake.

## Buying clothes that fit

Save your body measurements once under 📏 **My sizes** (next to **Try it on**). Every field is optional; more measurements give better advice:

- **Measurements:** height, weight, chest, waist, hips, inseam, neck, sleeve, shoulders and foot length, in inches and pounds or centimetres and kilograms. Most fields say how to measure them, and switching units converts what you've typed.
- **What you already know:** your usual shoe size, sizes that fit you well in specific brands (*"M in Uniqlo, 32x32 in Levi's 511"*), whether you like a slim, regular or relaxed fit, and anything else (*"broad shoulders, long arms"*).

Then, when you check clothes or shoes in **Before you buy**, paste the product link. The app notices that the item is something worn and sizes it automatically. Claude opens the seller's page, finds the size chart for that exact product (or the brand's chart if the page has none), and gives you:

- **the size to buy**, and the next-best size if you're between sizes or want a looser fit;
- **why**, in a sentence or two: how it will fit you, and where it may be tight or long;
- **your measurements next to the chart's** for that size, one row per measurement;
- **how sure it is** (high, medium or low), the chart it used, and any measurements you haven't saved that would make it more reliable.

It works with both kinds of size chart: ones that list body measurements, and ones that measure the garment itself (laid flat, "pit to pit"), where Claude allows extra room for the fit you like.

In this example, a fictional person with a 99 cm chest, 46 cm shoulders and long arms checks a Uniqlo slim-fit Oxford shirt. Claude found Uniqlo's garment chart, compared it with the saved measurements, and picked **M**, or L for a looser body:

<p align="center">
  <img src="docs/screenshots/mobile-my-sizes.png" width="36%" alt="My sizes: height, weight, chest, waist, hips, inseam, neck and sleeve in inches, each with a short how-to" />
  <img src="docs/screenshots/mobile-size-advice.png" width="36%" alt="Your size: M or L, likely fit, with an explanation and a table comparing chest, shoulder width and sleeve with the garment chart" />
</p>

If you save the item to your wishlist, the size goes with it. You can also ask the chat assistant (*"what size should I get in these boots?"*) and attach a link or photo. Your measurements stay in your own database and are only sent to Claude for a size check.

## Selling your things

Open any item you own and tap **Sell this**. Claude looks at your photos and details, checks what the same item has recently **sold** for (sold listings, not hopeful asking prices), and writes three listings at once, each in the style its buyers expect:

| Platform | Title and description | Price |
|---|---|---|
| **eBay** | Up to 80 characters of what buyers search for (brand, model, key specs, size, colour), and a plain, specific description with an honest condition note | Around the middle of recent sold prices, since buyers pay shipping and the seller pays ~13% fees |
| **Facebook Marketplace** | Short and searchable, with a friendly, brief description and a Marketplace category | A little above what you'd accept, because local buyers haggle |
| **Depop** | Brand, item, size and colour first, then condition and details, and up to 5 hashtags | Like eBay for clothing and accessories |

Prices are rounded to sensible numbers, and the reasoning and sources are shown so you can judge them. Here, for a used Olympus PEN E-PL3 with its kit lens, Claude found recent sales between $110 and $190 and priced it at $155 on eBay, $165 on Facebook Marketplace (room to haggle) and $160 on Depop:

<p align="center">
  <img src="docs/screenshots/mobile-sell-ebay.png" width="36%" alt="Sell: recently sold for $110–$190, Claude's pricing reasoning with sources, and the eBay draft with an 80-character title, price and description" />
  <img src="docs/screenshots/mobile-sell-facebook.png" width="36%" alt="The Facebook Marketplace listing: description, then copy buttons for the title, description and price, Save photos, and a button to open Facebook Marketplace, with the condition and category to pick" />
</p>
 Claude only describes what it can see or was told. If a photo shows a scratch, the listing says so; honest listings sell better and avoid returns. You can edit every title, description and price before posting.

**Posting:**

- **eBay** (once you've [connected it](#selling-on-ebay)): **Post to eBay** puts the listing live in about a minute. The app uploads your photos, picks the eBay category, fills in the item specifics and condition, and uses your shipping, payment and return policies. **Update on eBay** pushes later edits.
- **Facebook Marketplace and Depop** don't let apps post for you, so the app does everything else. Tap **Copy** next to the title, description and price, **Save photos** to your phone, and the link opens the platform's create-listing page. Paste, and you're done.

**After it sells:** tap **Mark sold** and pick where it sold. The app records the price, date and platform, ends the eBay listing (or lowers its quantity if you're selling several), and reminds you which other listings to take down. Sales made on eBay are noticed automatically. The item moves to the **Sold** tab, and Stats shows your profit.

## Tech stack

- [Next.js 16](https://nextjs.org/) (App Router), React 19, TypeScript, Tailwind CSS v4
- SQLite through [Drizzle ORM](https://orm.drizzle.team/) and [libSQL](https://github.com/tursodatabase/libsql). It's a local file by default and can point at [Turso](https://turso.tech/) for cloud hosting.
- [Claude API](https://docs.claude.com/) (`claude-opus-5`) with web search, for identification, value estimates and the chat assistant
- [ZXing](https://github.com/zxing-js/browser) for in-browser barcode scanning, and [Recharts](https://recharts.org/) for charts

## Getting started

You'll need Node.js 20+ and an [Anthropic API key](https://console.anthropic.com/). The key is only needed for the AI features.

```bash
git clone <this repo>
cd inventory-tracker
npm install
cp .env.example .env.local   # add your ANTHROPIC_API_KEY (and optionally APP_PASSWORD)
npm run build
npm start                    # http://localhost:3000
```

For development with hot reload, use `npm run dev`.

The database (`data/inventory.db`) and uploaded photos (`data/uploads/`) are created on first run, and migrations are applied automatically. To back everything up, copy the `data/` folder. Without an API key, everything except the AI features still works.

### Configuration (`.env.local`)

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Enables photo identification, the barcode fallback, value estimates and chat |
| `GEMINI_API_KEY` | Optional. Enables "Try it on" images of you wearing an outfit, and AI studio photos; Claude can't generate images, so [Gemini](https://aistudio.google.com/apikey) draws them. Outfit suggestions and "Remove background" work without it. |
| `GEMINI_IMAGE_MODEL` | Optional. The Gemini image model, `gemini-3.1-flash-image` by default |
| `DATABASE_URL` | Defaults to `file:./data/inventory.db`. Use `libsql://…` for Turso. |
| `DATABASE_AUTH_TOKEN` | Only needed for a remote libSQL database or Turso |
| `UPLOAD_DIR` | Where photos are stored. Defaults to `./data/uploads`. |
| `APP_PASSWORD` | If set, every page and API route requires signing in |
| `EBAY_CLIENT_ID`, `EBAY_CLIENT_SECRET`, `EBAY_RU_NAME` | Optional. Your eBay developer keys, for posting listings to eBay. See [Selling on eBay](#selling-on-ebay). |
| `EBAY_ENVIRONMENT` | Optional. `sandbox` to try it against eBay's sandbox; production by default |
| `MODEL_CACHE_DIR` | Where the background-removal model (about 225 MB, downloaded on first use) is kept. Defaults to `./.cache/models`. |

### Selling on eBay

eBay posting uses eBay's official Sell APIs with your own free developer keys. You set it up once:

1. Sign up at [developer.ebay.com](https://developer.ebay.com/) with your eBay account and create a **Production** keyset (the App ID is `EBAY_CLIENT_ID`, the Cert ID is `EBAY_CLIENT_SECRET`). eBay asks how you handle marketplace account deletion notifications; this app only stores your own listings, so you can choose the exemption.
2. Under **User Tokens → Get a Token from eBay via Your Application**, add a redirect URL (RuName). Set its **auth accepted URL** to `https://<your-app-address>/api/ebay/callback`, e.g. your Tailscale address. The RuName itself (it looks like `Your_Name-YourApp-PRD-abc123-defgh`) is `EBAY_RU_NAME`.
3. Put the three values in `.env.local` and restart the app.
4. In eBay Seller Hub, make sure you have a shipping, payment and return **business policy**. Every listing uses them.
5. Open any item → **Sell this** → eBay → **Connect eBay**, agree on eBay's page, then pick your ZIP code and policies.

The app gets access to your eBay listings and selling policies, nothing else. The tokens are kept in your database, and **Disconnect eBay** removes them.

## Using it on your phone

`npm start` accepts connections from your whole network, not just this computer. On the same Wi-Fi, open `http://<computer-ip>:3000` on your phone. You may need to open port 3000 in your firewall first, for example with `sudo firewall-cmd --add-port=3000/tcp`.

Browsers only allow **live camera video** on HTTPS pages, and the barcode scanner needs it. Photo capture uses the phone's normal camera app, so it works over plain HTTP. Two ways to get HTTPS:

- **[Tailscale](https://tailscale.com/) (recommended):** run `tailscale serve --bg 3000`, then open `https://<machine>.<tailnet>.ts.net` from any of your devices. It has a real certificate, and nothing is exposed to the public internet.
- **Self-signed certificate:** run `npm run dev:https`, then accept the browser's certificate warning on your phone.

Set `APP_PASSWORD` before the app is reachable from anywhere other than this computer.

## Deploying to the cloud

- **Database:** set `DATABASE_URL=libsql://…` and `DATABASE_AUTH_TOKEN` to use Turso. No code changes are needed.
- **Photos:** `lib/storage.ts` writes to local disk. On hosts with persistent volumes (Fly.io, Railway, a VPS), point `UPLOAD_DIR` at the volume. On serverless hosts, replace that module with S3 or R2 calls.

## How values are calculated

Each item counts at its **estimated value**, falling back to its **MSRP** and then its **purchase price**, multiplied by quantity. Gains and profits only include items that have a purchase price. Cards on the Owned tab show the **purchase price** instead, falling back to the estimate when it's missing.

## Project layout

| Path | Contents |
|---|---|
| `app/api/` | Route handlers: items, images, selling, barcode lookup, identify, reprice, buy check, stats, chat, login |
| `components/` | UI: inventory grid, add-item flow, barcode scanner, item details, stats, chat dock |
| `db/schema.ts`, `db/migrations/` | Database schema. After changing the schema, run `npm run db:generate`. |
| `lib/items.ts` | Item queries and the stats calculations |
| `lib/barcode.ts` | UPCitemdb lookup |
| `lib/ai/identify.ts` | Product identification and value estimates (Claude with web search) |
| `lib/ai/assistant.ts` | The chat assistant: inventory tools, photos, edit proposals, purchase checks and web search |
| `lib/ai/buy-check.ts`, `lib/ai/konmari.ts` | The "Before you buy" check and the KonMari guidance it uses |
| `lib/ai/outfits.ts`, `lib/ai/gemini.ts` | Outfit pairings (Claude), and try-on images and AI studio photos (Gemini) |
| `lib/images.ts` | Checks that suggested image URLs actually load |
| `lib/cutout.ts` | "Remove background": local cutout onto a plain backdrop |
| `lib/work-time.ts`, `lib/ai/taxes.ts` | Work time: prices as time worked, and the take-home tax estimate (Claude with web search) |
| `proxy.ts` | The optional password gate |

## Screenshot credits

The screenshots use sample data; the Work time, joy journal, sizing and selling ones use the demo data in `demo/`, and the size advice and listings in them were written by Claude. In the try-on example, the person, the boots and the wardrobe photos were generated with Gemini. The other product photos come from Wikimedia Commons:

| Item | Photo | License |
|---|---|---|
| Fujifilm X100V | [昼落ち](https://commons.wikimedia.org/wiki/File:Fujifilm_X100V_9_feb_2020b.jpg) | CC BY-SA 4.0 |
| Fender Stratocaster | [Stra2caster, derivative by Atlantictire](https://commons.wikimedia.org/wiki/File:Fender_Stratocaster_004-2.jpg) | Public domain |
| Nintendo Switch OLED | [PantheraLeo1359531](https://commons.wikimedia.org/wiki/File:Nintendo_Switch_%E2%80%93_OLED-Modell_mit_gedockter_Konsole_20230506_HOF01624_RAW-Export.png) | CC BY 4.0 |
| KitchenAid stand mixer | [Your Best Digs](https://commons.wikimedia.org/wiki/File:White_KitchenAid_mixer_(KSM150PSWH).jpg) | CC BY 2.0 |
| Apple Watch Sport | [thomersch](https://commons.wikimedia.org/wiki/File:Apple_Watch_Sport.jpg) | CC BY 4.0 |
| DeWalt drill | [TaurusEmerald](https://commons.wikimedia.org/wiki/File:DeWalt_20_Volt_Max_Cordless_Drill.jpg) | CC BY-SA 4.0 |
| iPad Air | [メイド理世](https://commons.wikimedia.org/wiki/File:About_iPad_Air_11-inch_(M2).jpg) | CC BY-SA 4.0 |
| LEGO Millennium Falcon | [Cappo80](https://commons.wikimedia.org/wiki/File:Millennium_falcon_lego.jpg) | Public domain |
| Road bike | [Roy Egloff](https://commons.wikimedia.org/wiki/File:CH.ZH.Affoltern-am-Albis_2024-03-30_road-bike-racing.jpg) | CC BY-SA 4.0 |
| Automatic pilot watch (Work time example) | [Stefan Bellini](https://commons.wikimedia.org/wiki/File:Fortis_Flieger_GMT_(edited).jpg) | CC0 |
| City bike (Work time example) | [Shams948](https://commons.wikimedia.org/wiki/File:Bicycle_02.jpg) | CC0 |
| Espresso machine (Work time example) | [Lesekreis](https://commons.wikimedia.org/wiki/File:Espressso_machine_2014.JPG) | CC0 |
| 15.6" laptop (Work time example) | [Wikimedia Commons](https://commons.wikimedia.org/wiki/File:15.6%22_%D0%9D%D0%BE%D1%83%D1%82%D0%B1%D1%83%D0%BA_HP_Laptop_15s-eq1319ur_%D1%87%D1%91%D1%80%D0%BD%D1%8B%D0%B9.jpg) | CC0 |
| Olive field jacket (try-on example) | [Anonymous](https://commons.wikimedia.org/wiki/File:(US)_JACKET,_FIELD,_M-1943_(STOCK_NO_55-J-190-55-J-192-98),_2002.1743.jpg) | CC0 |

Product names and trademarks belong to their owners.

## License

The code is source-available under the [PolyForm Noncommercial License 1.0.0](LICENSE): you're free to use, copy, modify and share it for personal, hobby, research, educational and other noncommercial purposes, but **not for commercial use**, such as selling it, offering it as a paid service, or using it in a business. For a commercial license, contact the author.

Versions published before this change were released under the MIT License, and copies obtained under it keep those terms.

The photos in `docs/screenshots/` that come from Wikimedia Commons keep their own licenses, listed under [Screenshot credits](#screenshot-credits).
