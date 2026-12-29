import { culpritSentence, describeIncident, describeStep, formatDelay, incidentLabel } from './case.js';

const allIncidents = (exhibits) => exhibits.flatMap(({ letter, incidents }) => incidents.map((incident) => ({ letter, incident })));

const pretty = (body) => {
  try {
    return JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    return body;
  }
};

/** The supporting text for an incident: stack, trace id, bodies. */
export function incidentDetail(incident) {
  const parts = [];
  if (incident.kind === 'request') {
    parts.push(`${incident.method} ${incident.url}`);
    parts.push(incident.status ? `Status ${incident.status} in ${formatDelay(incident.ms)}` : (incident.failure ?? 'No answer'));
    if (incident.trace) parts.push(incident.trace);
    if (incident.requestBody) parts.push(`Sent:\n${pretty(incident.requestBody)}`);
    if (incident.responseBody) parts.push(`Received:\n${pretty(incident.responseBody)}`);
  } else if (incident.kind === 'silence') {
    parts.push('Nothing on the page changed in the second after the click, and no error was raised.');
  } else if (incident.kind === 'resource') {
    parts.push(incident.url);
  } else {
    parts.push(incident.text);
    if (incident.stack) parts.push(incident.stack.startsWith(incident.text) ? incident.stack.slice(incident.text.length).trim() : incident.stack);
  }
  return parts.filter(Boolean).join('\n');
}

export function environmentRows(env) {
  return [
    ['Page', env.url], ['Browser', env.browser], ['System', env.system], ['Window', env.viewport],
    ['Language', env.language], ['Time zone', env.timeZone], ['Recorded', new Date(env.at).toString().replace(/ \(.*/, '')],
  ].filter(([, value]) => value);
}

// Markdown ---------------------------------------------------------------------

const escapeMd = (text) => String(text).replace(/([\\`*_[\]<>|#])/g, '\\$1');

function fence(text) {
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map(([ticks]) => ticks.length));
  const ticks = '`'.repeat(longest + 1);
  return `${ticks}\n${text}\n${ticks}`;
}

export function toMarkdown({ record, exhibits, culprit }) {
  const lines = [`# ${escapeMd(record.title)}`, ''];
  if (record.expected) lines.push('## Expected', '', escapeMd(record.expected), '');
  if (record.actual) lines.push('## What happened instead', '', escapeMd(record.actual), '');
  lines.push('## Steps to reproduce', '');
  const steps = exhibits.filter(({ step }) => step.kind !== 'scene');
  steps.forEach(({ letter, step, incidents }, index) => {
    lines.push(`${index + 1}. ${escapeMd(describeStep(step))} *(${letter})*`);
    for (const incident of incidents) {
      const times = incident.count > 1 ? ` (${incident.count} times)` : '';
      lines.push(`   - **${incidentLabel(incident)}:** ${escapeMd(describeIncident(incident))}${times}`);
    }
  });
  if (culprit) lines.push('', '## Prime suspect', '', escapeMd(culpritSentence(culprit)), '', '_Guessed from timing._');
  const evidence = allIncidents(exhibits);
  if (evidence.length) {
    lines.push('', '## Evidence', '');
    for (const { letter, incident } of evidence) {
      lines.push(`**${incidentLabel(incident)} after ${letter}**`, '', fence(incidentDetail(incident)), '');
    }
  }
  lines.push('', '## Environment', '', '| | |', '|---|---|');
  for (const [name, value] of environmentRows(record.env)) lines.push(`| ${name} | ${escapeMd(value)} |`);
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}

// curl ---------------------------------------------------------------------------

const shellQuote = (text) => `'${String(text).replaceAll("'", `'\\''`)}'`;

export function toCurl({ method, url, requestBody }) {
  const parts = [`curl -i -X ${/^[A-Z]+$/.test(method) ? method : 'GET'} ${shellQuote(url)}`];
  if (requestBody && !requestBody.startsWith('(')) {
    const isJson = /^[[{]/.test(requestBody);
    parts.push(`-H ${shellQuote(`content-type: ${isJson ? 'application/json' : 'application/x-www-form-urlencoded'}`)}`);
    parts.push(`--data-raw ${shellQuote(requestBody)}`);
  }
  return parts.join(' \\\n  ');
}

// Playwright -----------------------------------------------------------------------

// Characters that end a line in JavaScript or C#, besides those that JSON escapes.
const LINE_ENDS = /[\u0085\u2028\u2029]/g;
const quote = (text) => JSON.stringify(String(text)).replace(LINE_ENDS, (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`);
const oneLine = (text) => String(text).replace(/[\s\u0085]+/g, ' ');
const pascal = (text) => text.replace(/(^|[^\p{L}\p{N}]+)(\p{L}|\p{N})?/gu, (_, gap, char) => (char ?? '').toUpperCase());

const LANGUAGES = {
  typescript: {
    indent: '  ',
    comment: (text) => `// ${oneLine(text)}`,
    goto: (url) => `await page.goto(${quote(url)});`,
    arrive: (url) => `await page.waitForURL(${quote(url)});`,
    locator({ by, role, value, nth, of }) {
      const base = {
        testid: () => `getByTestId(${quote(value)})`,
        label: () => `getByLabel(${quote(value)}, { exact: true })`,
        placeholder: () => `getByPlaceholder(${quote(value)}, { exact: true })`,
        role: () => `getByRole(${quote(role)}, { name: ${quote(value)}, exact: true })`,
        css: () => `locator(${quote(value)})`,
      }[by]();
      return `page.${base}${of > 1 ? `.nth(${nth})` : ''}`;
    },
    click: (at) => `await ${at}.click();`,
    fill: (at, value) => `await ${at}.fill(${quote(value)});`,
    fillSecret: (at, name) => `await ${at}.fill(process.env.${name} ?? '');`,
    choose: (at, value) => `await ${at}.selectOption({ label: ${quote(value)} });`,
    check: (at, checked) => `await ${at}.${checked ? 'check' : 'uncheck'}();`,
    press: (at, key) => (at ? `await ${at}.press(${quote(key)});` : `await page.keyboard.press(${quote(key)});`),
    wrap: (record, body) => `import { test, expect } from '@playwright/test';

test(${quote(record.title)}, async ({ page }) => {
  const faults: string[] = [];
  page.on('pageerror', (error) => faults.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) faults.push(\`\${response.status()} \${response.url()}\`);
  });

${body}

  // Fails while the bug is there, passes once it is fixed. The pause lets late errors arrive.
  await page.waitForTimeout(1500);
  expect(faults).toEqual([]);
});
`,
  },
  csharp: {
    indent: '        ',
    comment: (text) => `// ${oneLine(text)}`,
    goto: (url) => `await Page.GotoAsync(${quote(url)});`,
    arrive: (url) => `await Page.WaitForURLAsync(${quote(url)});`,
    locator({ by, role, value, nth, of }) {
      const base = {
        testid: () => `GetByTestId(${quote(value)})`,
        label: () => `GetByLabel(${quote(value)}, new() { Exact = true })`,
        placeholder: () => `GetByPlaceholder(${quote(value)}, new() { Exact = true })`,
        role: () => `GetByRole(AriaRole.${pascal(role)}, new() { Name = ${quote(value)}, Exact = true })`,
        css: () => `Locator(${quote(value)})`,
      }[by]();
      return `Page.${base}${of > 1 ? `.Nth(${nth})` : ''}`;
    },
    click: (at) => `await ${at}.ClickAsync();`,
    fill: (at, value) => `await ${at}.FillAsync(${quote(value)});`,
    fillSecret: (at, name) => `await ${at}.FillAsync(Environment.GetEnvironmentVariable("${name}") ?? "");`,
    choose: (at, value) => `await ${at}.SelectOptionAsync(new SelectOptionValue { Label = ${quote(value)} });`,
    check: (at, checked) => `await ${at}.${checked ? 'CheckAsync' : 'UncheckAsync'}();`,
    press: (at, key) => (at ? `await ${at}.PressAsync(${quote(key)});` : `await Page.Keyboard.PressAsync(${quote(key)});`),
    wrap: (record, body) => `using Microsoft.Playwright;
using Microsoft.Playwright.Xunit;

public class Case${record.number}Tests : PageTest
{
    [Fact(DisplayName = ${quote(record.title)})]
    public async Task Reproduces_case_${record.number}()
    {
        var faults = new List<string>();
        Page.PageError += (_, error) => faults.Add(error);
        Page.Response += (_, response) =>
        {
            if (response.Status >= 400) faults.Add($"{response.Status} {response.Url}");
        };

${body}

        // Fails while the bug is there, passes once it is fixed. The pause lets late errors arrive.
        await Page.WaitForTimeoutAsync(1500);
        Assert.Empty(faults);
    }
}
`,
  },
};

const secretName = (target) =>
  `TEST_${(target?.name || 'SECRET').normalize('NFKD').replace(/[^A-Za-z\d]+/g, '_').replace(/^_+|_+$/g, '').toUpperCase() || 'SECRET'}`;

function stepCode(step, previous, lang) {
  const at = step.target ? lang.locator(step.target.locator) : null;
  switch (step.kind) {
    case 'visit': return ['click', 'press', 'visit'].includes(previous?.kind) ? lang.arrive(step.url) : lang.goto(step.url);
    case 'click': return lang.click(at);
    case 'fill': return step.secret ? lang.fillSecret(at, secretName(step.target)) : lang.fill(at, step.value);
    case 'choose': return lang.choose(at, step.value);
    case 'check': return lang.check(at, step.checked);
    case 'press': return lang.press(at, step.key);
    case 'attach': return lang.comment(`Attach ${step.value} here: ${at}`);
    case 'note': return lang.comment(`Note: ${step.text}`);
    default: return null;
  }
}

/** @param {'typescript' | 'csharp'} language */
export function toPlaywright({ record, exhibits }, language) {
  const lang = LANGUAGES[language];
  const steps = exhibits.map(({ step }) => step);
  const body = steps
    .map((step, index) => stepCode(step, steps[index - 1], lang))
    .filter(Boolean)
    .map((line) => lang.indent + line)
    .join('\n');
  return lang.wrap(record, body);
}
