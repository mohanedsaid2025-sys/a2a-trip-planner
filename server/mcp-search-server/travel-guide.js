// Real places for a destination, from Wikivoyage: a free travel guide with an open API (no key).
// Its pages list every sight, restaurant and hotel in a fixed form: name, address, price, hours.

const HEADERS = {
  "User-Agent":
    "A2A-trip-planner/1.0 (https://github.com/abdalrhmn2021/A2A-trip-planner)",
};
const LIMITS = { see: 16, do: 4, eat: 6, sleep: 4 };
const TITLES = {
  see: "Sights",
  do: "Activities",
  eat: "Restaurants",
  sleep: "Hotels",
};

async function query(site, params) {
  const search = new URLSearchParams({
    action: "query",
    format: "json",
    formatversion: "2",
    ...params,
  });
  const res = await fetch(`https://${site}/w/api.php?${search}`, {
    headers: HEADERS,
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`${site} answered ${res.status}`);
  const pages = (await res.json()).query?.pages ?? [];
  return pages.sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
}

/** "إسطنبول، تركيا" → "Istanbul": the guide is in English, so Arabic names go through Wikipedia. */
async function englishName(destination) {
  const name = destination.split(/[,،]/)[0].trim();
  if (!/[\u0600-\u06FF]/.test(name)) return name;
  const [page] = await query("ar.wikipedia.org", {
    generator: "search",
    gsrsearch: name,
    gsrlimit: "1",
    prop: "langlinks",
    lllang: "en",
  });
  return page?.langlinks?.[0]?.title ?? name;
}

/** The guide's own title for a place, following redirects, or the closest match. */
async function guideTitle(name) {
  const [exact] = await query("en.wikivoyage.org", {
    titles: name,
    redirects: "1",
  });
  if (exact && !exact.missing && !exact.invalid) return exact.title;
  const [found] = await query("en.wikivoyage.org", {
    generator: "search",
    gsrsearch: name,
    gsrlimit: "1",
  });
  return found?.title ?? null;
}

function plainText(wikitext) {
  let text = wikitext
    .replace(/<ref[\s\S]*?(<\/ref>|\/>)/g, "")
    .replace(/<!--[\s\S]*?-->/g, "");
  // {{TRY|650}} → TRY 650; every other template is dropped.
  text = text
    .replace(/\{\{([A-Z]{3})\|([^{}|]+)[^{}]*\}\}/g, "$1 $2")
    .replace(/\{\{[^{}]*\}\}/g, "");
  return text
    .replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, "")
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/\[https?:\S+\s*([^\]]*)\]/g, "$1")
    .replace(/'{2,}/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();
}

/** Reads one {{see | name=… | price=…}} block, starting at its opening braces. */
function readListing(wikitext, start) {
  const parts = [];
  let braces = 0;
  let links = 0;
  let from = start + 2;
  for (let i = start; i < wikitext.length; i++) {
    const two = wikitext.slice(i, i + 2);
    if (two === "{{") {
      braces++;
      i++;
    } else if (two === "}}") {
      braces--;
      if (braces === 0) {
        parts.push(wikitext.slice(from, i));
        break;
      }
      i++;
    } else if (two === "[[") {
      links++;
      i++;
    } else if (two === "]]") {
      links--;
      i++;
    } else if (wikitext[i] === "|" && braces === 1 && links <= 0) {
      parts.push(wikitext.slice(from, i));
      from = i + 1;
    }
  }
  const fields = {};
  for (const part of parts.slice(1)) {
    const named = part.match(/^\s*([\w-]+)\s*=([\s\S]*)$/);
    if (named) fields[named[1]] = plainText(named[2]);
    else fields.text ??= plainText(part);
  }
  return fields;
}

export function listingsOf(wikitext) {
  const found = { see: [], do: [], eat: [], sleep: [] };
  for (const match of wikitext.matchAll(/\{\{(see|do|eat|sleep)\s*\|/gi)) {
    const listing = readListing(wikitext, match.index);
    if (
      listing.name &&
      !/^(temporarily |permanently )?closed/i.test(listing.hours ?? "")
    )
      found[match[1].toLowerCase()].push(listing);
  }
  return found;
}

/** The guide's red box for places governments advise against visiting, if the page has one. */
export function warningOf(wikitext) {
  const start = wikitext.search(/\{\{warningbox\s*\|/i);
  if (start < 0) return null;
  const fields = readListing(wikitext, start);
  return fields.text ?? fields["1"] ?? null;
}

function shorten(text, max) {
  return text.length <= max
    ? text
    : `${text.slice(0, max).replace(/\s+\S*$/, "")}…`;
}

function listingLine(listing, area) {
  // Prices age, so say which year each one is from.
  const year = listing.lastedit?.slice(0, 4);
  const facts = [
    listing.address && shorten(listing.address, 50),
    area,
    listing.price &&
      `price${year ? ` in ${year}` : ""}: ${shorten(listing.price, 60)}`,
    listing.hours && `hours: ${shorten(listing.hours, 45)}`,
  ].filter(Boolean);
  const about = listing.content ? `. ${shorten(listing.content, 90)}` : "";
  return `- ${listing.name}${facts.length > 0 ? ` (${facts.join("; ")})` : ""}${about}`;
}

/** Best-known places first, each district getting a share that fits how much it has to offer. */
function pick(pages, kind) {
  const ranked = pages.flatMap(({ area, listings }) =>
    [...listings[kind]]
      .sort((a, b) => Boolean(b.wikipedia) - Boolean(a.wikipedia))
      .map((listing, i, all) => ({
        listing,
        area,
        rank: (i + 0.5) / all.length,
      })),
  );
  ranked.sort((a, b) => a.rank - b.rank);

  const chosen = new Map();
  for (const item of ranked) {
    if (chosen.size === LIMITS[kind]) break;
    if (!chosen.has(item.listing.name)) chosen.set(item.listing.name, item);
  }
  return [...chosen.values()];
}

const pageUrl = (page) =>
  `https://en.wikivoyage.org/wiki/${encodeURIComponent(page.replace(/ /g, "_"))}`;

/**
 * Returns { text, sources, warning }, or null when the guide has nothing on this destination.
 * text is empty when the page lists no places; warning is set where travel is advised against.
 */
export async function travelGuide(destination) {
  const title = await guideTitle(await englishName(destination));
  if (!title) return null;

  // A big city keeps its places in district pages ("Istanbul/Galata"), so read those as well.
  const results = await query("en.wikivoyage.org", {
    generator: "search",
    gsrsearch: `${title} intitle:"${title}"`,
    gsrlimit: "10",
    prop: "revisions",
    rvprop: "content",
    rvslots: "main",
  });
  const pages = results
    .filter(
      (page) => page.title === title || page.title.startsWith(`${title}/`),
    )
    .map((page) => ({
      title: page.title,
      area: page.title.split("/")[1],
      listings: listingsOf(page.revisions?.[0]?.slots?.main?.content ?? ""),
    }));

  const used = new Set();
  const sections = [];
  for (const kind of Object.keys(LIMITS)) {
    const chosen = pick(pages, kind);
    if (chosen.length === 0) continue;
    for (const { area } of chosen) used.add(area ? `${title}/${area}` : title);
    sections.push(
      `${TITLES[kind]}:\n${chosen.map(({ listing, area }) => listingLine(listing, area)).join("\n")}`,
    );
  }

  const main = results.find((page) => page.title === title);
  const warningText = warningOf(
    main?.revisions?.[0]?.slots?.main?.content ?? "",
  );
  const warning = warningText
    ? { text: shorten(warningText, 700), url: pageUrl(title) }
    : null;
  if (sections.length === 0 && !warning) return null;

  return {
    text:
      sections.length > 0
        ? `Wikivoyage travel guide for ${title}:\n\n${sections.join("\n\n")}`
        : "",
    warning,
    sources: [...used].map((page) => ({
      title: `Wikivoyage: ${page}`,
      url: pageUrl(page),
    })),
  };
}
