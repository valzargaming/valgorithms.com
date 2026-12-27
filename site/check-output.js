'use strict';

const fs = require('fs');
const path = require('path');
const { BRAND_IMAGE, serializePayload } = require('./link-preview');

const OUT = process.env.OUTPUT_DIR || 'dist';
const TEMPLATES = path.join('site', 'templates');
const STATIC = path.join('site', 'static');

function fail(message) {
  console.error(`Site output check failed: ${message}`);
  process.exitCode = 1;
}

function filesBelow(root, relative = '') {
  const directory = path.join(root, relative);
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const child = path.join(relative, entry.name);
    return entry.isDirectory() ? filesBelow(root, child) : [child];
  });
}

if (!fs.existsSync(OUT)) {
  fail(`missing output directory ${OUT}`);
  process.exit(1);
}

const expectedPages = fs.readdirSync(TEMPLATES).filter((name) => name.endsWith('.html')).sort();
let buildInfo;
try {
  buildInfo = JSON.parse(fs.readFileSync(path.join(OUT, 'build-info.json'), 'utf8'));
} catch (error) {
  fail(`build-info.json is missing or invalid (${error.message})`);
  process.exit(1);
}

if (!Array.isArray(buildInfo.pages) || JSON.stringify([...buildInfo.pages].sort()) !== JSON.stringify(expectedPages)) {
  fail('build-info.json page list does not match site/templates');
}

for (const page of expectedPages) {
  const output = path.join(OUT, page);
  if (!fs.existsSync(output) || fs.statSync(output).size === 0) fail(`missing or empty page ${page}`);
}

for (const relative of filesBelow(STATIC)) {
  const output = path.join(OUT, relative);
  if (!fs.existsSync(output)) fail(`static asset was not copied: ${relative}`);
}

for (const relative of ['ecosystem.html', 'data/ecosystem.json', 'data/releases.json', 'data/newsletter.json']) {
  const output = path.join(OUT, relative);
  if (!fs.existsSync(output) || fs.statSync(output).size === 0) fail(`missing shared ecosystem output: ${relative}`);
}

// Keep the approved mission copy intact and between the introduction and projects.
const homepage = fs.readFileSync(path.join(OUT, 'index.html'), 'utf8');
const missionSections = [...homepage.matchAll(/<section id="mission" class="panel" aria-labelledby="mission-heading">([\s\S]*?)<\/section>/g)];
if (missionSections.length !== 1) {
  fail('homepage must contain exactly one accessible mission panel');
} else {
  const mission = missionSections[0];
  if (!mission[1].includes('<h2 id="mission-heading">My mission</h2>')) fail('mission heading is missing');
  const paragraphs = [...mission[1].matchAll(/<p(?: class="panel-lede")?>([\s\S]*?)<\/p>/g)].map((match) => match[1].trim());
  const expected = [
    'My work is grounded in science, curiosity, and practical problem-solving. I believe in testing ideas, sharing knowledge, and improving our methods when the evidence supports it. AI-assisted programming belongs in that process, alongside human understanding, careful review, and responsibility for the result.',
    'I also respect art as an expression of human creativity. The skill, intent, and effort behind creative work deserve recognition. Respecting that work means crediting its contributors and honoring the terms under which it is shared.',
    'My goal is to build useful, accessible technology through open collaboration, while supporting both scientific progress and artistic expression.',
  ];
  if (JSON.stringify(paragraphs) !== JSON.stringify(expected)) fail('mission paragraphs do not match the approved copy');
  const hero = homepage.indexOf('<section class="hero">');
  const heroEnd = homepage.indexOf('</section>', hero);
  const frontier = homepage.indexOf('<section id="frontier-systems"');
  if (hero < 0 || heroEnd < 0 || mission.index <= heroEnd || frontier <= mission.index) fail('mission panel must follow the hero and precede Frontier Systems');
}

// Preserve the requested project hierarchy and usable links in generated output.
const featured = homepage.match(/<section id="civilization-13"[^>]*>([\s\S]*?)<\/section>/);
const research = homepage.match(/<section id="frontier-systems"[^>]*>([\s\S]*?)<\/section>/);
if (!featured || !featured[0].includes('aria-labelledby="civ13-heading"') || !featured[1].includes('Featured game in development')) fail('Civilization 13 must be an accessible featured game');
if (featured && (homepage.indexOf(featured[0]) > homepage.indexOf('id="mission"') || homepage.indexOf(featured[0]) > homepage.indexOf('id="support"'))) fail('Civ13 must precede mission and support');
for (const url of ['https://civ13.com/', 'https://civ13.com/#join', 'https://civ13.github.io/Civ13/wiki/', 'https://civ13.github.io/roadmap.html', 'https://github.com/Civ13/Civ13']) {
  if (!featured?.[1].includes(`href="${url}"`)) fail(`featured game missing ${url}`);
}
if (!research || !research[1].includes('Research projects') || !research[1].includes('exploratory research project') || /ko-fi|Support development|Game in development/.test(research[1])) fail('Frontier Systems must remain research, without primary game fundraising');
const gamesShelf = homepage.slice(homepage.indexOf('<h3 class="shelf-group">Games</h3>'), homepage.indexOf('<section id="frontier-systems"'));
if (!gamesShelf.includes('Civilization 13') || gamesShelf.includes('Frontier Systems')) fail('games shelf must feature Civ13, not classify Frontier Systems as active game development');

const expectedCname = process.env.CNAME || 'www.valgorithms.com';
const cnamePath = path.join(OUT, 'CNAME');
if (!fs.existsSync(cnamePath)) {
  fail('missing CNAME');
} else {
  const cname = fs.readFileSync(cnamePath, 'utf8').trim();
  if (!cname || cname !== expectedCname) fail(`CNAME is ${JSON.stringify(cname)}, expected ${JSON.stringify(expectedCname)}`);
  if (buildInfo.cname !== cname) fail('CNAME does not match build-info.json');
}

const embedPages = ['index.html', 'ecosystem.html', 'newsletter.html'];
const previewPages = expectedPages.filter((page) => !['discord.html', 'twitch.html'].includes(page));
if (JSON.stringify((buildInfo.previews || []).map((preview) => preview.page).sort()) !== JSON.stringify(previewPages.sort())) fail('preview page list does not match public pages');
for (const preview of buildInfo.previews || []) {
  const html = fs.readFileSync(path.join(OUT, preview.page), 'utf8');
  const head = html.match(/<head>([\s\S]*?)<\/head>/i)?.[1] || '';
  const escape = (value) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const tags = { 'og:title': preview.title, 'og:url': preview.url, 'og:image': preview.image,
    'og:image:width': String(BRAND_IMAGE.width), 'og:image:height': String(BRAND_IMAGE.height), 'og:image:type': BRAND_IMAGE.type };
  for (const [key, value] of Object.entries(tags)) {
    if (!head.includes(`<meta property="${key}" content="${escape(value)}" />`)) fail(`${preview.page}: missing or incorrect ${key}`);
  }
  if (!head.includes(`<link rel="canonical" href="${escape(preview.url)}" />`)) fail(`${preview.page}: incorrect canonical`);
  for (const key of ['og:description', 'og:site_name', 'og:image:alt', 'twitter:card', 'twitter:title', 'twitter:description', 'twitter:image', 'theme-color']) {
    if (!new RegExp(`<meta (?:name|property)="${key}" content="[^"]+"`).test(head)) fail(`${preview.page}: missing ${key}`);
  }
  const scripts = [...head.matchAll(/<script id="discord:component-embed" type="application\/json">([\s\S]*?)<\/script>/g)];
  if (scripts.length !== (embedPages.includes(preview.page) ? 1 : 0)) fail(`${preview.page}: incorrect component embed count`);
  for (const [, json] of scripts) {
    try {
      if (Buffer.byteLength(json, 'utf8') > 3000 || /[<>&%\u2028\u2029]|\{\{/.test(json)) throw new Error('unsafe or oversized script');
      const payload = JSON.parse(json);
      serializePayload(payload);
      if (payload.component.components[0].accessory.media.url !== preview.image) throw new Error('incorrect brand image');
    } catch (error) { fail(`${preview.page}: invalid component embed (${error.message})`); }
  }
}
const brand = fs.readFileSync(path.join(OUT, BRAND_IMAGE.path));
if (brand.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' || brand.readUInt32BE(16) !== BRAND_IMAGE.width || brand.readUInt32BE(20) !== BRAND_IMAGE.height) fail('brand image does not match declared PNG dimensions');

if (process.exitCode) process.exit(process.exitCode);
console.log(`Validated ${expectedPages.length} pages and ${filesBelow(STATIC).length} static assets in ${OUT}/`);
