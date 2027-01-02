// Browser check page: gives the cases this browser's canvas, graphics card, encoder and video player, then shows the table and its Markdown.
import { capabilityLabel, CREATIVE_CAPABILITIES, probeCreativeCapabilities } from '../../src/capabilities.mjs';
import { createGpuPixelProcessor } from '../../src/gpu-pixels.mjs';
import { decodeMediaAudio, seekMedia, waitMediaReady } from '../../src/video-export.mjs';
import { CHECK_CASES, browserName, countChecks, formatCheckTable, runChecks } from './cases.mjs';

const $ = id => document.getElementById(id);
const GROUPS = { looks: 'Looks', canvas: 'Canvas', gpu: 'Graphics card', video: 'Video export' };
const SHOWN = { pass: 'Pass', fail: 'Fail', skip: 'Not run' };
const CAMERA = new Set(['camera']); // Not checked here, so not reported as missing.
const createCanvas = (width, height) => Object.assign(document.createElement('canvas'), { width, height });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const node = (tag, text, className = '') => Object.assign(document.createElement(tag), { textContent: text, className });
let controller;

// The peer from an import map, else a copy beside this page; without one the encoding checks say so and do not run.
async function loadMediabunny() {
  for (const name of ['mediabunny', './vendor/mediabunny.mjs']) { try { return await import(name); } catch { /* Try the next place. */ } }
  return null;
}
async function loadPixels() {
  if (!navigator.gpu) return { pixels: null, pixelsReason: isSecureContext ? 'This browser has no WebGPU.' : 'WebGPU needs https or localhost.' };
  try { return { pixels: await createGpuPixelProcessor() }; } catch (error) { return { pixels: null, pixelsReason: error.message }; }
}
/** Open a finished file in the page's player, so the check sees what a viewer would. */
async function readVideo(blob, { signal }) {
  const video = $('player'), url = URL.createObjectURL(blob);
  const close = () => { video.pause(); video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); };
  try {
    video.src = url;
    // Phones load no frames until a muted inline video has played.
    await Promise.race([video.play().catch(() => {}), pause(1500)]);
    video.pause();
    await waitMediaReady(video, { signal });
    // A recorded WebM has no length until the player has looked for its end.
    if (!Number.isFinite(video.duration)) { await seekMedia(video, 1e6, { signal }); for (let i = 0; i < 20 && !Number.isFinite(video.duration); i++) await pause(50); }
  } catch (error) { close(); throw error; }
  const { videoWidth: width, videoHeight: height } = video, context = createCanvas(width, height).getContext('2d', { willReadFrequently: true });
  return {
    width, height, duration: video.duration, close,
    async pixelsAt(seconds, options) {
      await seekMedia(video, seconds, options);
      await pause(120); // Some players report the seek just before they show the frame.
      context.drawImage(video, 0, 0, width, height);
      return context.getImageData(0, 0, width, height).data;
    },
  };
}

function addRow({ title, group, status, detail }) {
  const body = $('table').tBodies[0];
  if (body.dataset.group !== group) { const row = document.createElement('tr'), head = node('th', GROUPS[group], 'group'); head.colSpan = 3; head.scope = 'rowgroup'; row.append(head); body.append(row); body.dataset.group = group; }
  const row = document.createElement('tr'); row.append(node('td', title), node('td', SHOWN[status], status), node('td', detail)); body.append(row);
}
async function run() {
  controller = new AbortController();
  const { signal } = controller, body = $('table').tBodies[0];
  $('run').disabled = true; $('stop').disabled = false; $('copy').disabled = true; $('copied').textContent = ''; $('markdown').value = ''; body.replaceChildren(); delete body.dataset.group; $('table').hidden = false;
  $('status').textContent = 'Getting ready…';
  let card;
  try {
    const [report, mediabunny] = await Promise.all([probeCreativeCapabilities({ signal, devices: false }), loadMediabunny()]);
    card = await loadPixels();
    const env = { scope: globalThis, createCanvas, mediabunny, readVideo, decodeAudio: decodeMediaAudio, now: () => performance.now(), pause, ...card };
    const missing = CREATIVE_CAPABILITIES.filter(name => !CAMERA.has(name) && !report.features[name]).map(capabilityLabel);
    const results = await runChecks(env, {
      cases: CHECK_CASES, signal, onResult: addRow,
      onStart: (item, { index, total }) => { $('status').textContent = `Check ${index + 1} of ${total}: ${item.title}`; },
    });
    $('markdown').value = formatCheckTable(results, [
      browserName(navigator), new Date().toISOString().slice(0, 10), isSecureContext ? null : 'Opened without https, so WebGPU and WebCodecs are off.',
      missing.length ? `Missing here: ${missing.join(', ')}.` : 'Every browser feature the SDK looks for is here.', report.gpu?.fallback ? 'WebGPU runs in software here.' : null,
      signal.aborted ? `Stopped after ${results.length} of ${CHECK_CASES.length} checks.` : null,
    ]);
    $('status').textContent = `${signal.aborted ? 'Stopped. ' : ''}${countChecks(results)}.`;
    $('copy').disabled = false; window.__checkResults = results;
  } catch (error) { $('status').textContent = `The checks could not start: ${error.message}`; }
  finally { card?.pixels?.destroy(); $('run').disabled = false; $('stop').disabled = true; }
}
$('run').addEventListener('click', run);
$('stop').addEventListener('click', () => controller?.abort());
$('copy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('markdown').value); $('copied').textContent = 'Copied.'; }
  catch { $('markdown').focus(); $('markdown').select(); $('copied').textContent = 'Copying is blocked here. The text is selected, so copy it yourself.'; }
});
if (new URLSearchParams(location.search).has('auto')) run();
