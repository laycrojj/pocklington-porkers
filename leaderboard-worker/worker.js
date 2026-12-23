// Pigs Might Fly leaderboard: a Cloudflare Worker with a D1 database.
//   POST /start                       -> { run }          called when a game begins
//   POST /score { run, name, score }  -> { ok: true }     called when a player adds their score
//   GET  /scores?board=season|all     -> { scores: [...] } top 10

// Browsers on other websites can't use the leaderboard. localhost is here for testing.
const ORIGINS = [
  "https://pockporkers.co.uk",
  "https://www.pockporkers.co.uk",
  "http://localhost:8000",
];

// These match SPEED, SPACING and FIRST_X in pigs-might-fly/game.js.
const FIRST_POINT_MS = ((520 + 60 - 124) / 150) * 1000; // about 3 seconds to the first point
const EACH_POINT_MS = (270 / 150) * 1000;               // 1.8 seconds for each one after
const SLACK_MS = 2000;                                   // allows for slow connections
const RUN_LIFETIME_MS = 3 * 60 * 60 * 1000;
const PER_MINUTE = 120; // per connection. Generous, as the whole clubhouse may share one

// The nickname filter's word list is a private Cloudflare setting called BLOCKED_WORDS, not in this repo.
// It's a comma-separated list. Words match whole words only; words starting with * match anywhere in a name.
function readBlocked(env) {
  const list = String(env.BLOCKED_WORDS || "").toLowerCase().split(",").map((w) => w.trim()).filter(Boolean);
  return {
    whole: list.filter((w) => !w.startsWith("*")),
    anywhere: list.filter((w) => w.startsWith("*")).map((w) => w.slice(1)).filter(Boolean),
  };
}

const hits = new Map();
function tooMany(ip) {
  const minute = Math.floor(Date.now() / 60000);
  if (hits.size > 5000) hits.clear();
  const seen = hits.get(ip);
  const count = seen && seen.minute === minute ? seen.count + 1 : 1;
  hits.set(ip, { minute, count });
  return count > PER_MINUTE;
}

function season(now) {
  const d = new Date(now);
  return String(d.getUTCMonth() >= 7 ? d.getUTCFullYear() : d.getUTCFullYear() - 1); // starts 1 August
}

function cleanName(value) {
  if (typeof value !== "string") return null;
  const name = value.normalize("NFKC").trim().replace(/\s+/g, " ");
  return /^[\p{L}\p{N}][\p{L}\p{N} .'\-]{1,11}$/u.test(name) ? name : null;
}

function isRude(name, blocked) {
  const plain = name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "")
    .replace(/0/g, "o").replace(/1/g, "i").replace(/3/g, "e").replace(/4/g, "a").replace(/5/g, "s").replace(/7/g, "t");
  const joined = plain.replace(/[^\p{L}]/gu, "").replace("scunthorpe", "");
  const words = plain.split(/[^\p{L}]+/u).concat(joined);
  return blocked.anywhere.some((w) => joined.includes(w)) || words.some((w) => blocked.whole.includes(w));
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    const headers = { "Content-Type": "application/json", "Cache-Control": "no-store", "Vary": "Origin" };
    if (ORIGINS.includes(origin)) headers["Access-Control-Allow-Origin"] = origin;
    const reply = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: { ...headers, "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Max-Age": "86400" } });
    }

    const url = new URL(request.url);
    const route = `${request.method} ${url.pathname}`;

    try {
      if (route === "GET /scores") {
        const board = url.searchParams.get("board") === "all" ? "all" : season(Date.now());
        const { results } = await env.DB.prepare(
          "SELECT name, score FROM scores WHERE board = ? ORDER BY score DESC, created_at LIMIT 10"
        ).bind(board).all();
        return reply({ scores: results });
      }

      if (request.method === "POST") {
        if (!ORIGINS.includes(origin)) return reply({ error: "Not allowed" }, 403);
        if (tooMany(request.headers.get("CF-Connecting-IP") || "local")) return reply({ error: "Too many goes at once. Try again in a minute." }, 429);
      }

      if (route === "POST /start") {
        const run = crypto.randomUUID();
        await env.DB.prepare("INSERT INTO runs (id, started_at) VALUES (?, ?)").bind(run, Date.now()).run();
        return reply({ run });
      }

      if (route === "POST /score") {
        const text = await request.text();
        let body = null;
        try { if (text.length < 1000) body = JSON.parse(text); } catch { /* handled below */ }
        const score = body?.score;
        if (typeof body?.run !== "string" || !Number.isInteger(score) || score < 1 || score > 9999) return reply({ error: "That score didn't look right." }, 400);

        // Check the name first, so a rejected name doesn't use up the player's go
        const name = cleanName(body.name);
        if (!name) return reply({ error: "Use 2 to 12 letters or numbers." }, 400);
        const blocked = readBlocked(env);
        if (!blocked.whole.length && !blocked.anywhere.length) {
          console.error("BLOCKED_WORDS isn't set. See step 5 in README.md.");
          return reply({ error: "The leaderboard isn't ready yet. Try again later." }, 503);
        }
        if (isRude(name, blocked)) return reply({ error: "Keep it clean! Try another nickname." }, 400);

        // Deleting the run as we read it means each game can only be submitted once
        const now = Date.now();
        const run = await env.DB.prepare("DELETE FROM runs WHERE id = ? RETURNING started_at").bind(body.run).first();
        const took = run ? now - run.started_at : 0;
        const needed = FIRST_POINT_MS + (score - 1) * EACH_POINT_MS - SLACK_MS;
        if (!run || took > RUN_LIFETIME_MS || took < needed) return reply({ error: "That score couldn't be added." }, 400);

        const add = env.DB.prepare(
          `INSERT INTO scores (board, name_key, name, score, created_at) VALUES (?1, ?2, ?3, ?4, ?5)
           ON CONFLICT (board, name_key) DO UPDATE SET name = ?3, score = ?4, created_at = ?5 WHERE ?4 > scores.score`
        );
        const key = name.toLowerCase();
        await env.DB.batch([
          add.bind("all", key, name, score, now),
          add.bind(season(now), key, name, score, now),
          env.DB.prepare("DELETE FROM runs WHERE started_at < ?").bind(now - RUN_LIFETIME_MS),
        ]);
        return reply({ ok: true });
      }

      return reply({ error: "Not found" }, 404);
    } catch (error) {
      console.error(error);
      return reply({ error: "The leaderboard is having a breather. Try again later." }, 500);
    }
  },
};
