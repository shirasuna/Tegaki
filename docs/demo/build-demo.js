/*
 * Builds docs/Tegaki_demo.mp4 (1920x1080): replays docs/demo/steps.js against
 * the real panel in headless Edge (After Effects is mocked), photographs every
 * step that has a `shot`, and joins the photos with ffmpeg.
 *
 *   node docs/demo/build-demo.js            build everything
 *   node docs/demo/build-demo.js 40         only photograph shot 40 (for checking)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const here = __dirname;
const panel = path.resolve(here, '../../panel').replace(/\\/g, '/');
const out = path.resolve(here, '../Tegaki_demo.mp4');
const work = path.join(os.tmpdir(), 'tegaki_demo');
const steps = require('./steps.js');

const edge = ['C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'].find(fs.existsSync);
if (!edge) { throw new Error('Microsoft Edge not found'); }

fs.mkdirSync(work, { recursive: true });

// ---- the page: the panel + a caption bar, a pointer and a full-screen card
let html = fs.readFileSync(panel + '/index.html', 'utf8');
const style = `<base href="file:///${panel}/"><style>
  /* fixed pixel layout: the page must look the same while it runs and when it is photographed */
  html, body { width: 1280px; height: 720px; overflow: hidden; position: relative; background: #111 !important; }
  #app { width: 1280px; height: 656px !important; }
  #stage.stale #frameImg { opacity: 1 !important; }
  #toast { display: none !important; }
  #saveState { visibility: hidden; }
  #demoCaption {
    position: absolute; left: 0; top: 656px; width: 1280px; height: 64px; display: flex; align-items: center; justify-content: center;
    background: #0d0f12; color: #fff; font: 600 22px "Yu Gothic UI", Meiryo, sans-serif; letter-spacing: .02em;
    border-top: 2px solid #1473e6; z-index: 50;
  }
  #demoCursor { position: absolute; display: none; width: 22px; height: 22px; margin: -2px 0 0 -3px; z-index: 60; pointer-events: none; }
  #demoCard {
    position: absolute; left: 0; top: 0; width: 1280px; height: 720px; z-index: 70; display: none; flex-direction: column;
    align-items: center; justify-content: center; text-align: center;
    background: radial-gradient(circle at 50% 40%, #1d2a3d, #0b0d10); color: #fff; font-family: "Yu Gothic UI", Meiryo, sans-serif;
  }
  #demoCard h1 { margin: 0 0 18px; font-size: 96px; letter-spacing: .04em; }
  #demoCard h1 small { font-size: 34px; color: #8fb8ff; font-weight: 400; }
  #demoCard p { margin: 0; font-size: 30px; line-height: 1.6; color: #cfd6de; }
  #demoCard ul { margin: 10px 0 0; padding: 0; list-style: none; font-size: 26px; line-height: 2; color: #dfe5ec; text-align: left; }
  #demoCard li::before { content: "✓"; color: #1473e6; margin-right: 14px; }
</style>`;
const mock = `<script>
window.__AENOTE_LANG__ = 'ja';
window.__frame = 12;
window.__AENOTE_MOCK__ = { evalScript: function (code, cb) {
  var r = 'ok';
  if (code.indexOf('AENOTE.state') === 0) {
    r = JSON.stringify({ proj: 'C:/work/shot010.aep', n: 3, comp: { id: 7, name: 'Shot_010', w: 1920, h: 1080, par: 1, fps: 24,
      frames: 240, start: 1001, frame: window.__frame, bg: [0, 0, 0], um: [[70, 'カット2'], [160, 'カット3']] } });
  }
  if (code.indexOf('AENOTE.setFrame') === 0) { window.__frame = parseInt(code.split(',')[1], 10); }
  setTimeout(function () { cb(r); }, 5);
} };
try { localStorage.removeItem('aetegaki'); } catch (e) {}
</script>`;
const extra = `<div id="demoCaption"></div><div id="demoCard"></div>
<svg id="demoCursor" viewBox="0 0 22 22"><path d="M3 2 L3 18 L7.5 14 L10.5 20.5 L13 19.3 L10 13 L16 13 Z" fill="#fff" stroke="#000" stroke-width="1.3" stroke-linejoin="round"/></svg>
<script src="file:///${here.replace(/\\/g, '/')}/steps.js"></script>
<script src="file:///${here.replace(/\\/g, '/')}/page-runner.js"></script>`;
html = html.replace('<head>', '<head>' + style)
  .replace('<script src="js/i18n.js">', mock + '<script src="js/i18n.js">')
  .replace('</body>', extra + '</body>');
const page = path.join(work, 'demo.html');
fs.writeFileSync(page, html);

// ---- photograph
const shots = [];
steps.forEach((s, i) => { if (s.shot) { shots.push({ step: i, hold: s.shot }); } });
const only = process.argv[2] ? parseInt(process.argv[2], 10) : -1;

function photograph(n) {
  const file = path.join(work, 'f' + String(n).padStart(4, '0') + '.png');
  if (fs.existsSync(file)) { fs.unlinkSync(file); }
  // virtual time needed: start-up + every wait up to this step (generous)
  let budget = 3000;
  for (let i = 0; i <= shots[n].step; i++) { budget += steps[i].a === 'tldown' ? 1000 : (steps[i].sel === '#prev' ? 1000 : 150); }
  spawnSync(edge, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--allow-file-access-from-files',
    '--force-device-scale-factor=1.5', '--window-size=1280,720', '--virtual-time-budget=' + budget,
    '--user-data-dir=' + path.join(work, 'profile'),
    '--screenshot=' + file, 'file:///' + page.replace(/\\/g, '/') + '#' + shots[n].step], { stdio: 'ignore' });
  if (!fs.existsSync(file)) { throw new Error('no screenshot for shot ' + n); }
  return file;
}

if (only >= 0) {
  console.log('shot ' + only + ' of ' + shots.length + ' (step ' + shots[only].step + ') -> ' + photograph(only));
  process.exit(0);
}

console.log(shots.length + ' shots, ' + shots.reduce((a, s) => a + s.hold, 0).toFixed(1) + ' s');
const list = [];
shots.forEach((s, n) => {
  const f = photograph(n);
  list.push("file '" + f.replace(/\\/g, '/') + "'", 'duration ' + s.hold);
  if ((n + 1) % 10 === 0) { console.log('  ' + (n + 1) + ' / ' + shots.length); }
});
list.push(list[list.length - 2]); // the concat demuxer needs the last file twice
const listFile = path.join(work, 'list.txt');
fs.writeFileSync(listFile, list.join('\n') + '\n');

const r = spawnSync('ffmpeg', ['-y', '-f', 'concat', '-safe', '0', '-i', listFile,
  '-vf', 'scale=1920:1080:flags=lanczos,fps=30,format=yuv420p', '-c:v', 'libx264', '-crf', '18', '-preset', 'slow',
  '-movflags', '+faststart', out], { encoding: 'utf8' });
if (r.status !== 0) { console.error(r.stderr.split('\n').slice(-15).join('\n')); process.exit(1); }
console.log('Built ' + out);
