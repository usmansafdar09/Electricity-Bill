/**
 * "How it works" page. Builds every section from arch-content.ts so English and
 * Urdu stay in step, and reads the live figures from data.json (the same file
 * the calculator uses) so the numbers here cannot drift from the app.
 */
import "./style.css";
import "./arch.css";
import { initTheme } from "./theme";
import { getLang, initialLang, setLang, type Lang } from "./i18n";
import { content, type ArchContent, type Flow, type Stage, type Tag } from "./arch-content";

const $ = (id: string) => document.getElementById(id) as HTMLElement;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
}

/** Tag pill: coloured dot plus words, so colour is never the only signal. */
function tagPill(tag: Tag, c: ArchContent): HTMLElement {
  const p = el("span", `tag tag-${tag}`);
  p.append(el("i"), document.createTextNode(c.legend[tag]));
  return p;
}

function chip(name: string, note?: string): HTMLElement {
  const c = el("span", "chip");
  c.append(el("b", undefined, name));
  if (note) c.append(el("small", undefined, note));
  return c;
}

function section(id: string, title: string): HTMLElement {
  const s = el("section", "a-sec");
  s.id = id;
  s.setAttribute("aria-labelledby", `${id}-h`);
  const h = el("h2", undefined, title);
  h.id = `${id}-h`;
  s.append(h);
  return s;
}

function stageItem(s: Stage, n: number, c: ArchContent): HTMLElement {
  const li = el("li", "stage");
  li.append(el("span", "num", String(n)));
  const body = el("div", "stage-body");
  const head = el("div", "stage-head");
  head.append(el("h3", undefined, s.title), tagPill(s.tag, c));
  const chips = el("div", "chips");
  s.chips.forEach((x) => chips.append(chip(x)));
  body.append(head, chips, el("p", "kicker", c.labels.whatHappens), el("p", undefined, s.text));
  li.append(body);
  return li;
}

function flowCard(f: Flow, c: ArchContent): HTMLDetailsElement {
  const d = el("details", "flow");
  d.id = `flow-${f.id}`;
  const sum = el("summary");
  sum.append(el("span", "flow-title", f.title), el("span", "flow-sub", f.sub));
  d.append(sum);
  const ol = el("ol", "steps");
  f.steps.forEach((s, i) => {
    const li = el("li");
    const head = el("div", "step-head");
    head.append(el("span", "num sm", String(i + 1)), el("b", undefined, s.title), tagPill(s.tag, c));
    li.append(head, el("p", undefined, s.what));
    const stops = el("p", "stops");
    stops.append(el("span", "kicker", `${c.labels.stops}: `), document.createTextNode(s.stops));
    li.append(stops);
    if (s.files) {
      const fl = el("p", "files");
      fl.append(el("span", "kicker", `${c.labels.files}: `), el("code", undefined, s.files));
      li.append(fl);
    }
    ol.append(li);
  });
  d.append(ol);
  return d;
}

/** Three lanes left to right (top to bottom on a phone); the last one is the private box. */
function whereDiagram(c: ArchContent): HTMLElement {
  const wrap = el("div", "lanes");
  c.where.lanes.forEach((l, i) => {
    if (i > 0) wrap.append(el("span", "arrow"));
    const lane = el("div", i === c.where.lanes.length - 1 ? "lane private" : "lane");
    lane.append(el("h3", undefined, l.title), el("p", "note", l.note));
    const ul = el("ul");
    l.items.forEach((x) => ul.append(el("li", undefined, x)));
    lane.append(ul);
    if (i === c.where.lanes.length - 1) lane.append(el("p", "lock-note", c.where.lock));
    wrap.append(lane);
  });
  return wrap;
}

interface DataFile {
  components: unknown[]; tariff: unknown[]; peakHours: unknown[];
  sources: Record<string, { publisher: string; title: string; url: string }>;
}

async function loadData(): Promise<DataFile | undefined> {
  try {
    const r = await fetch("./data.json");
    return r.ok ? ((await r.json()) as DataFile) : undefined;
  } catch {
    return undefined;
  }
}

let data: DataFile | undefined;
let loaded = false;

function render() {
  const lang: Lang = getLang();
  const c = content[lang];
  document.title = c.docTitle;
  $("a-brand").textContent = c.brand;
  $("a-back").textContent = c.back;
  $("a-h1").textContent = c.h1;
  $("a-lede").textContent = c.lede;
  $("a-lock").textContent = c.lock;
  $("a-foot").textContent = c.foot;

  const open = new Set(Array.from(document.querySelectorAll("details.flow[open]"), (d) => d.id)); // keep cards open
  const root = $("arch");
  root.replaceChildren();

  // On this page
  const secs: [string, string][] = [
    ["pipeline", c.pipeline.title], ["where", c.where.title], ["flows", c.flows.title], ["stack", c.tools.title],
    ["honest", c.honest.title], ["stats", c.stats.title], ["sources", c.sources.title], ["rules", c.rules.title], ["limits", c.limits.title],
  ];
  const nav = el("nav", "toc");
  nav.setAttribute("aria-label", c.toc);
  nav.append(el("p", "kicker", c.toc));
  const tl = el("ul");
  secs.forEach(([id, title]) => {
    const a = el("a", undefined, title);
    a.href = `#${id}`;
    const li = el("li");
    li.append(a);
    tl.append(li);
  });
  nav.append(tl);
  root.append(nav);

  // Legend
  const legend = el("div", "legend");
  legend.append(el("span", "kicker", c.legend.title));
  (["data", "code", "reader"] as Tag[]).forEach((k) => legend.append(tagPill(k, c)));
  root.append(legend);

  // Pipeline
  const p = section("pipeline", c.pipeline.title);
  p.append(el("p", "intro", c.pipeline.intro));
  const ol = el("ol", "stages");
  c.pipeline.stages.forEach((s, i) => ol.append(stageItem(s, i + 1, c)));
  p.append(ol);
  root.append(p);

  // Where things run
  const w = section("where", c.where.title);
  w.append(el("p", "intro", c.where.intro), whereDiagram(c));
  root.append(w);

  // Flows
  const f = section("flows", c.flows.title);
  f.append(el("p", "intro", c.flows.intro));
  c.flows.cards.forEach((x) => {
    const card = flowCard(x, c);
    card.open = open.has(card.id);
    f.append(card);
  });
  root.append(f);

  // Tools and checks
  const st = section("stack", c.tools.title);
  const sc = el("div", "chips big");
  c.tools.chips.forEach((x) => sc.append(chip(x.name, x.note)));
  st.append(sc);
  root.append(st);
  const h = section("honest", c.honest.title);
  const hc = el("div", "chips big");
  c.honest.chips.forEach((x) => hc.append(chip(x.name, x.note)));
  h.append(hc);
  root.append(h);

  // Live numbers
  const s = section("stats", c.stats.title);
  s.append(el("p", "intro", c.stats.intro));
  if (data) {
    const tiles = el("div", "tiles");
    const vals = [data.tariff.length, data.components.length, data.peakHours.length, Object.keys(data.sources).length];
    vals.forEach((v, i) => {
      const tile = el("div", "tile");
      tile.append(el("b", undefined, String(v)), el("span", undefined, c.stats.labels[i]));
      tiles.append(tile);
    });
    s.append(tiles);
  } else if (loaded) {
    s.append(el("p", "note", c.stats.fail));
  }
  root.append(s);

  // Sources, straight from the data file
  const so = section("sources", c.sources.title);
  so.append(el("p", "intro", c.sources.intro));
  if (data) {
    const ul = el("ul", "src");
    Object.values(data.sources).forEach((x) => {
      const li = el("li");
      const a = el("a", undefined, x.title);
      a.href = x.url;
      a.rel = "noopener";
      li.append(el("b", undefined, `${x.publisher}: `), a);
      ul.append(li);
    });
    so.append(ul);
  }
  root.append(so);

  // Rules and limits
  for (const [id, block] of [["rules", c.rules], ["limits", c.limits]] as const) {
    const r = section(id, block.title);
    const ul = el("ul", "rules");
    block.items.forEach((x) => ul.append(el("li", undefined, x)));
    r.append(ul);
    root.append(r);
  }
}

document.querySelectorAll<HTMLButtonElement>(".lang button").forEach((b) =>
  b.addEventListener("click", () => { setLang(b.dataset.lang as Lang); render(); }),
);
initTheme();
setLang(initialLang(), false);
render();
loadData().then((d) => { data = d; loaded = true; render(); });
