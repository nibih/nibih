import { mkdir, writeFile } from "node:fs/promises";

const USERNAME = "nibih";
const TOKEN = process.env.PROFILE_STATS_TOKEN || process.env.GITHUB_TOKEN;

if (!TOKEN) {
  console.error("Missing PROFILE_STATS_TOKEN or GITHUB_TOKEN environment variable.");
  process.exit(1);
}

const QUERY = `
  query ($login: String!) {
    user(login: $login) {
      contributionsCollection {
        totalCommitContributions
        totalPullRequestContributions
        totalIssueContributions
        restrictedContributionsCount
        contributionCalendar {
          totalContributions
          weeks {
            contributionDays {
              contributionCount
            }
          }
        }
      }
      repositories(first: 100, ownerAffiliations: OWNER, isFork: false) {
        totalCount
        nodes {
          stargazerCount
          languages(first: 8, orderBy: { field: SIZE, direction: DESC }) {
            edges {
              size
              node {
                name
                color
              }
            }
          }
        }
      }
    }
  }
`;

function escapeXml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function formatNum(n) {
  return new Intl.NumberFormat("en-US").format(n);
}

async function fetchStats() {
  const res = await fetch("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      "User-Agent": "nibih-profile-telemetry"
    },
    body: JSON.stringify({ query: QUERY, variables: { login: USERNAME } })
  });

  if (!res.ok) {
    throw new Error(`GitHub GraphQL HTTP ${res.status}: ${await res.text()}`);
  }

  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`GitHub GraphQL errors: ${JSON.stringify(json.errors)}`);
  }

  const user = json.data.user;
  const cc = user.contributionsCollection;
  const calendar = cc.contributionCalendar;

  const weeks = calendar.weeks.slice(-16).map((w) =>
    w.contributionDays.reduce((sum, d) => sum + d.contributionCount, 0)
  );

  const langTotals = new Map();
  let totalStars = 0;
  for (const repo of user.repositories.nodes) {
    totalStars += repo.stargazerCount;
    for (const edge of repo.languages.edges) {
      const prev = langTotals.get(edge.node.name) || {
        name: edge.node.name,
        color: edge.node.color || "#64748b",
        size: 0
      };
      prev.size += edge.size;
      langTotals.set(edge.node.name, prev);
    }
  }

  const sortedLangs = [...langTotals.values()].sort((a, b) => b.size - a.size);
  const topLangs = sortedLangs.slice(0, 5);
  const totalBytes = topLangs.reduce((sum, l) => sum + l.size, 0) || 1;
  const languages = topLangs.map((l) => ({
    ...l,
    pct: Math.max(1, Math.round((l.size / totalBytes) * 100))
  }));

  return {
    totalContributions: calendar.totalContributions,
    commits: cc.totalCommitContributions + cc.restrictedContributionsCount,
    prsAndIssues: cc.totalPullRequestContributions + cc.totalIssueContributions,
    repos: user.repositories.totalCount,
    stars: totalStars,
    weeks,
    languages,
    updatedAt: new Date().toISOString().slice(0, 16).replace("T", " ") + " UTC"
  };
}

function renderCard(stats, theme) {
  const isDark = theme === "dark";
  const c = isDark
    ? {
        bg: "#0b1220",
        border: "#334155",
        rule: "#1e293b",
        ink: "#f1f5f9",
        muted: "#94a3b8",
        subtle: "#64748b",
        accent: "#38bdf8",
        teal: "#2dd4bf",
        amber: "#ffb703",
        barBg: "#1e293b"
      }
    : {
        bg: "#f5f4f0",
        border: "#cbd5e1",
        rule: "#e2e0d8",
        ink: "#0b1f3a",
        muted: "#475569",
        subtle: "#64748b",
        accent: "#0052a5",
        teal: "#0d9488",
        amber: "#d97706",
        barBg: "#e2e0d8"
      };

  // Stacked language bar (width = 240)
  let barOffset = 0;
  const barWidth = 240;
  const barSegments = stats.languages
    .map((lang, idx) => {
      const w =
        idx === stats.languages.length - 1
          ? Math.max(4, barWidth - barOffset)
          : Math.max(6, Math.round((lang.size / stats.languages.reduce((s, x) => s + x.size, 0)) * barWidth));
      const x = barOffset;
      barOffset += w;
      return `<rect x="${x}" y="0" width="${w}" height="8" fill="${escapeXml(lang.color)}"/>`;
    })
    .join("");

  const langRows = stats.languages
    .map((lang, i) => {
      const y = 74 + i * 19;
      return `
    <circle cx="332" cy="${y - 3.5}" r="3.5" fill="${escapeXml(lang.color)}"/>
    <text x="344" y="${y}" class="sans" font-size="11.5" font-weight="600" fill="${c.ink}">${escapeXml(lang.name)}</text>
    <text x="568" y="${y}" class="mono" font-size="11" fill="${c.muted}" text-anchor="end">${lang.pct}%</text>`;
    })
    .join("");

  // 16-week sparkline bars (x=612..868, width=256)
  const maxWeek = Math.max(1, ...stats.weeks);
  const weekBars = stats.weeks
    .map((count, i) => {
      const x = 612 + i * 16;
      const h = count === 0 ? 3 : Math.max(6, Math.round((count / maxWeek) * 72));
      const y = 136 - h;
      const fill = count === 0 ? c.barBg : count >= maxWeek * 0.7 ? c.amber : c.accent;
      return `<rect x="${x}" y="${y}" width="11" height="${h}" rx="2" fill="${fill}"/>`;
    })
    .join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 185" width="900" height="185" role="img" aria-label="GitHub Telemetry for @nibih">
  <style>
    .sans { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'Inter', Helvetica, Arial, sans-serif; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; }
  </style>

  <rect width="900" height="185" rx="10" fill="${c.bg}"/>
  <rect x="0.75" y="0.75" width="898.5" height="183.5" rx="9.5" fill="none" stroke="${c.border}" stroke-width="1.5"/>

  <!-- Header Strip -->
  <line x1="0" y1="34" x2="900" y2="34" stroke="${c.rule}" stroke-width="1"/>
  <text x="24" y="21" class="mono" font-size="10.5" font-weight="700" fill="${c.accent}" letter-spacing="0.06em">TELEMETRY · @NIBIH</text>
  <text x="876" y="21" class="mono" font-size="10" fill="${c.subtle}" text-anchor="end">UPDATED ${escapeXml(stats.updatedAt)}</text>

  <!-- Column 1: Metrics -->
  <text x="24" y="58" class="mono" font-size="10" font-weight="700" fill="${c.muted}" letter-spacing="0.05em">12-MONTH ACTIVITY</text>
  <text x="24" y="92" class="sans" font-size="28" font-weight="800" fill="${c.ink}" letter-spacing="-0.02em">${escapeXml(formatNum(stats.totalContributions))}</text>
  <text x="24" y="108" class="sans" font-size="11" fill="${c.muted}">contributions (commits, PRs &amp; issues)</text>

  <text x="24" y="138" class="mono" font-size="11" fill="${c.ink}" font-weight="600">${escapeXml(formatNum(stats.commits))}</text>
  <text x="24" y="153" class="mono" font-size="9.5" fill="${c.subtle}">COMMITS</text>

  <text x="112" y="138" class="mono" font-size="11" fill="${c.ink}" font-weight="600">${escapeXml(formatNum(stats.prsAndIssues))}</text>
  <text x="112" y="153" class="mono" font-size="9.5" fill="${c.subtle}">PRS &amp; ISSUES</text>

  <text x="210" y="138" class="mono" font-size="11" fill="${c.ink}" font-weight="600">${escapeXml(formatNum(stats.repos))} / ${escapeXml(formatNum(stats.stars))}★</text>
  <text x="210" y="153" class="mono" font-size="9.5" fill="${c.subtle}">REPOS / STARS</text>

  <!-- Dividers -->
  <line x1="306" y1="46" x2="306" y2="170" stroke="${c.rule}" stroke-width="1"/>
  <line x1="590" y1="46" x2="590" y2="170" stroke="${c.rule}" stroke-width="1"/>

  <!-- Column 2: Languages -->
  <text x="328" y="55" class="mono" font-size="10" font-weight="700" fill="${c.muted}" letter-spacing="0.05em">PRIMARY LANGUAGES</text>
  ${langRows}
  <g transform="translate(328, 162)">
    <clipPath id="lang-clip-${theme}">
      <rect x="0" y="0" width="${barWidth}" height="8" rx="4"/>
    </clipPath>
    <g clip-path="url(#lang-clip-${theme})">
      ${barSegments}
    </g>
  </g>

  <!-- Column 3: 16-Week Pulse -->
  <text x="612" y="55" class="mono" font-size="10" font-weight="700" fill="${c.muted}" letter-spacing="0.05em">16-WEEK PULSE</text>
  ${weekBars}
  <text x="612" y="158" class="mono" font-size="9.5" fill="${c.subtle}">16W AGO</text>
  <text x="868" y="158" class="mono" font-size="9.5" fill="${c.teal}" text-anchor="end">THIS WEEK</text>
</svg>
`;
}

const stats = await fetchStats();
await mkdir("assets", { recursive: true });
await writeFile("assets/stats-light.svg", renderCard(stats, "light"), "utf8");
await writeFile("assets/stats-dark.svg", renderCard(stats, "dark"), "utf8");
console.log("Generated assets/stats-light.svg and assets/stats-dark.svg", stats);
