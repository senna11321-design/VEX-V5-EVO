import type { MatchStatistics } from "@evo/core";

const esc = (text: string) => text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/**
 * The match statistics panel: a score timeline (red and blue lines, each
 * labelled with its name at the end so colour is not the only cue) and a
 * per-robot action table. Pure HTML/SVG, no chart library.
 */
export function statsHtml(stats: MatchStatistics): string {
  const w = 480;
  const h = 160;
  const pad = { l: 34, r: 48, t: 10, b: 24 };
  const last = stats.timeline.at(-1);
  const tMax = Math.max(1, last?.t_s ?? 1);
  const sMax = Math.max(5, ...stats.timeline.map((s) => Math.max(s.red, s.blue)));
  const x = (t: number) => pad.l + (t / tMax) * (w - pad.l - pad.r);
  const y = (v: number) => h - pad.b - (v / sMax) * (h - pad.t - pad.b);
  const line = (key: "red" | "blue") => stats.timeline.map((s) => `${x(s.t_s).toFixed(1)},${y(s[key]).toFixed(1)}`).join(" ");
  const endLabel = (key: "red" | "blue") => (last === undefined ? "" : `<text x="${x(last.t_s) + 4}" y="${y(last[key]) + 4}" class="stats-label">${key} ${last[key]}</text>`);
  const ticks = [0, Math.round(sMax / 2), sMax].map((v) => `<text x="${pad.l - 6}" y="${y(v) + 4}" text-anchor="end" class="stats-axis">${v}</text><line x1="${pad.l}" x2="${w - pad.r}" y1="${y(v)}" y2="${y(v)}" class="stats-grid"/>`).join("");
  const summary = `Final field score red ${last?.red ?? 0}, blue ${last?.blue ?? 0}. Largest lead: red by ${stats.largestLead.red}, blue by ${stats.largestLead.blue}.`;
  const rows = Object.entries(stats.perRobot).map(([id, c]) => `<tr><th scope="row">${esc(id)}</th><td>${c.grab}</td><td>${c.stack}</td><td>${c.release}</td><td>${c.toggle}</td></tr>`).join("");
  return `<p id="p-stats-summary">${esc(summary)}</p>
    <svg viewBox="0 0 ${w} ${h}" class="stats-chart" role="img" aria-labelledby="p-stats-summary">
      ${ticks}
      <text x="${pad.l}" y="${h - 6}" class="stats-axis">0 s</text><text x="${w - pad.r}" y="${h - 6}" text-anchor="end" class="stats-axis">${tMax.toFixed(0)} s</text>
      <polyline points="${line("red")}" class="stats-red"/><polyline points="${line("blue")}" class="stats-blue"/>
      ${endLabel("red")}${endLabel("blue")}
    </svg>
    <table class="stats-table"><caption>Mechanism actions per robot</caption>
      <thead><tr><th scope="col">Robot</th><th scope="col">Grabs</th><th scope="col">Stacks</th><th scope="col">Releases</th><th scope="col">Toggles</th></tr></thead>
      <tbody>${rows}</tbody></table>`;
}
