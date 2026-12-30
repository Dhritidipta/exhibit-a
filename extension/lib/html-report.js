import { caseData, DATA_ID } from './case-file.js';
import { caseName, culpritSentence, describeIncident, describeStep, incidentLabel } from './case.js';
import { environmentRows, incidentDetail } from './exporters.js';

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (text) => String(text ?? '').replace(/[&<>"']/g, (char) => ENTITIES[char]);

/** Marks trusted markup so that the html tag does not escape it again. */
class Markup {
  constructor(text) { this.text = text; }
}
const render = (value) => {
  if (value instanceof Markup) return value.text;
  if (Array.isArray(value)) return value.map(render).join('');
  return value == null || value === false ? '' : escapeHtml(value);
};
const html = (strings, ...values) => new Markup(strings.reduce((out, part, i) => out + render(values[i - 1]) + part));

const CSS = `
body{margin:0;background:#dfe3e5;color:#17191c;font:15px/1.5 "Segoe UI",system-ui,sans-serif}
main{max-width:1000px;margin:0 auto;padding:32px 20px 60px}
h1,h2,h3,.tent{font-family:Bahnschrift,"DIN Alternate","Segoe UI",system-ui,sans-serif}
h1{font-size:32px;line-height:1.2;margin:4px 0 20px;overflow-wrap:anywhere}h2{font-size:21px;margin:34px 0 12px}
.meta{color:#565d64;margin:0}.suspect{background:#ffd21f;padding:16px 20px;border-radius:3px;overflow-wrap:anywhere}
.suspect strong{display:block;font-size:14px}.two{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:16px;margin-top:16px}
.card{background:#fff;border-radius:3px;padding:14px 18px;overflow-wrap:anywhere;white-space:pre-wrap}
section{background:#fff;border-radius:3px;margin-bottom:18px;overflow:hidden;break-inside:avoid}
h3{display:flex;gap:12px;align-items:center;margin:0;padding:12px 16px;font-size:18px;line-height:1.35;overflow-wrap:anywhere}
.tent{display:inline-grid;place-items:center;min-width:30px;height:30px;padding:0 5px;box-sizing:border-box;background:#ffd21f;font-weight:700;font-size:17px;border-radius:2px;box-shadow:inset 0 -4px 0 #0000002e;flex:none}
.photo{position:relative;overflow:hidden;border-block:1px solid #c9cfd3}.photo img{display:block;width:100%}
.outline{position:absolute;border:3px solid #ffd21f;box-shadow:0 0 0 1px #17191c,inset 0 0 0 1px #17191c;border-radius:3px}
.pin{position:absolute;transform:translate(-50%,-50%);box-shadow:0 3px 8px #0007}
.finding{padding:12px 16px}.finding b{color:#b3261e}
pre{background:#eef0f1;margin:8px 0 0;padding:12px;font:13px/1.5 "Cascadia Mono",Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere}
table{border-collapse:collapse}td{padding:3px 20px 3px 0;vertical-align:top;overflow-wrap:anywhere}td:first-child{color:#565d64;white-space:nowrap}
@media print{body{background:#fff;print-color-adjust:exact;-webkit-print-color-adjust:exact}}`;

const percent = (part, whole) => `${((100 * part) / whole).toFixed(2)}%`;

function photoOf({ letter, step, photoId }, images) {
  if (!images.has(photoId)) return null;
  const { view, target, point } = step;
  const rect = target?.rect.width ? target.rect : null;
  const spot = point ?? (rect && { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
  return html`<div class="photo"><img data-photo="${photoId}" src="${images.get(photoId)}" alt="The page at Exhibit ${letter}">${
    rect && html`<span class="outline" style="left:${percent(rect.x - 4, view.width)};top:${percent(rect.y - 4, view.height)};width:${percent(rect.width + 2, view.width)};height:${percent(rect.height + 2, view.height)}"></span>`}${
    spot && html`<span class="tent pin" style="left:${percent(spot.x, view.width)};top:${percent(spot.y, view.height)}">${letter}</span>`}</div>`;
}

/**
 * A single file that opens anywhere, runs no scripts and loads nothing from the network.
 * The script element holds data only, for opening the report in another Exhibit A.
 */
export function toHtml({ record, exhibits, culprit }, images) {
  return html`<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'">
<title>${record.title}</title><style>${new Markup(CSS)}</style></head><body><main>
<p class="meta">${caseName(record)}, recorded ${new Date(record.startedAt).toLocaleString()}</p>
<h1>${record.title}</h1>
${culprit && html`<div class="suspect"><strong>Prime suspect, going by timing</strong>${culpritSentence(culprit)}</div>`}
<div class="two">${record.expected && html`<div class="card"><b>Expected</b>
${record.expected}</div>`}${record.actual && html`<div class="card"><b>What happened instead</b>
${record.actual}</div>`}</div>
<h2>Exhibits</h2>
${exhibits.map((exhibit) => html`<section><h3><span class="tent">${exhibit.letter}</span><span>${describeStep(exhibit.step)}</span></h3>${photoOf(exhibit, images)}${
    exhibit.incidents.map((incident) => html`<div class="finding"><b>${incidentLabel(incident)}${incident.count > 1 && ` ×${incident.count}`}:</b> ${describeIncident(incident)}<pre>${incidentDetail(incident)}</pre></div>`)}</section>
`)}
<h2>Environment</h2><div class="card"><table>${environmentRows(record.env).map(([name, value]) => html`<tr><td>${name}</td><td>${value}</td></tr>`)}</table></div>
</main><script type="application/json" id="${DATA_ID}">${new Markup(caseData({ record, exhibits }, new Set(images.keys())))}</script></body></html>
`.text;
}
