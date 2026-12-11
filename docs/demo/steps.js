/*
 * The script of the demo video: a flat list of small actions that the page
 * (page-runner.js) replays against the real panel. An action with `shot: s`
 * is a frame of the video, held for s seconds.
 *
 * x / y are fractions of the picture (0..1). Used by both the browser page
 * and build-demo.js (which only reads `shot`).
 */
(function (root) {
  var S = [];
  function add(o) { S.push(o); return o; }
  function cap(text) { add({ a: 'caption', text: text }); }
  function click(sel, shot) { add({ a: 'click', sel: sel, shot: shot }); }
  function tool(name, shot) { click('[data-tool=' + name + ']', shot); }
  function color(hex) { click('[data-color="' + hex + '"]'); }
  function hold(s) { add({ a: 'wait', ms: 50, shot: s }); }
  // a drag along pts, photographed `shots` times on the way (plus once when finished)
  function drag(pts, shots, pen, endHold) {
    var every = Math.max(1, Math.round((pts.length - 1) / shots)), i;
    add({ a: 'down', x: pts[0][0], y: pts[0][1], pr: pen ? 0.25 : 0 });
    for (i = 1; i < pts.length; i++) {
      add({ a: 'move', x: pts[i][0], y: pts[i][1], pr: pen ? Math.min(1, 0.25 + i / pts.length) : 0,
            shot: (i % every === 0 && i < pts.length - 1) ? 0.12 : 0 });
    }
    add({ a: 'up', x: pts[pts.length - 1][0], y: pts[pts.length - 1][1], pr: pen ? 0.2 : 0, shot: endHold || 0.5 });
  }
  function line(a, b, n) { var p = [], i; for (i = 0; i <= n; i++) { p.push([a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n]); } return p; }
  function typeInto(sel, text, parts, endHold) {
    var i, n;
    for (i = 1; i <= parts; i++) {
      n = Math.ceil(text.length * i / parts);
      add({ a: 'type', sel: sel, text: text.slice(0, n), shot: i === parts ? (endHold || 1.2) : 0.22 });
    }
  }

  // ---------------------------------------------------------------- 0. title
  add({ a: 'card', html: '<h1>Tegaki</h1><p>After Effects の画面に、レイヤーを汚さず<br>手書きで指示を書き込むパネル</p>', shot: 3 });
  add({ a: 'card', html: '' });

  // ---------------------------------------------------------------- 1. draw
  cap('AE の現在のフレームが、そのままパネルに映ります');
  add({ a: 'cursor', x: 0.5, y: 0.5, shot: 2.6 });

  cap('囲む・矢印・文字で、絵の上に直接描き込みます');
  tool('ellipse', 0.6);
  drag(line([0.41, 0.41], [0.56, 0.62], 10), 5, false, 0.6);
  tool('arrow', 0.4);
  drag(line([0.76, 0.63], [0.58, 0.55], 8), 4, false, 0.6);
  tool('text', 0.4);
  add({ a: 'down', x: 0.60, y: 0.74 });
  add({ a: 'up', x: 0.60, y: 0.74, shot: 0.4 });
  add({ a: 'editor', text: '腕を', shot: 0.25 });
  add({ a: 'editor', text: '腕をもっと', shot: 0.25 });
  add({ a: 'editor', text: '腕をもっと速く！', shot: 0.5 });
  add({ a: 'editorCommit', shot: 1.4 });

  cap('メモを書くと、タイムラインのマーカー名にもなります');
  typeInto('#memo', '腕の振りを2コマ前倒し', 4, 1.8);

  // ---------------------------------------------------------------- 2. more notes
  cap('フレームを移動して、次の指示を書いていきます');
  add({ a: 'tldown', f: 80 });
  add({ a: 'tlup', f: 80, shot: 1.0 });
  tool('marker', 0.3); color('#ffd60a');
  drag(line([0.08, 0.80], [0.52, 0.78], 10), 5, false, 0.5);
  typeInto('#memo', '地面の影をもう少し濃く', 3, 1.2);

  add({ a: 'tldown', f: 175 });
  add({ a: 'tlup', f: 175, shot: 0.8 });
  tool('pen', 0.3); color('#0a84ff');
  (function () {
    var p = [], i;
    for (i = 0; i <= 28; i++) { p.push([0.775 + 0.085 * Math.cos(i / 28 * 6.6 - 1.2), 0.27 + 0.15 * Math.sin(i / 28 * 6.6 - 1.2)]); }
    drag(p, 7, true, 0.5);
  }());
  typeInto('#memo', '太陽のにじみを強める', 3, 1.4);

  // ---------------------------------------------------------------- 3. timeline
  cap('ミニタイムラインで全体が見渡せます。赤＝未対応、◆＝自分で打ったマーカー');
  add({ a: 'tlmove', f: 12, shot: 1.6 });
  add({ a: 'tlmove', f: 70, shot: 1.4 });
  add({ a: 'tlmove', f: 80, shot: 1.4 });
  cap('クリックすると、その指示のフレームへ移動します');
  add({ a: 'tldown', f: 80 });
  add({ a: 'tlup', f: 80, shot: 1.6 });

  // ---------------------------------------------------------------- 4. done
  cap('直し終わった指示は、消さずに「済」にします');
  click('#done', 1.8);
  cap('「未対応のみ」にすると、残っている指示だけを回れます');
  click('#optOpenOnly', 1.4);
  click('#prev', 2.0);
  click('#optOpenOnly', 0.6);

  // ---------------------------------------------------------------- 5. zoom
  cap('拡大して、細かいところにも描けます');
  add({ a: 'wheel', x: 0.47, y: 0.5, dy: -100, shot: 0.25 });
  add({ a: 'wheel', x: 0.47, y: 0.5, dy: -100, shot: 0.25 });
  add({ a: 'wheel', x: 0.47, y: 0.5, dy: -100, shot: 0.25 });
  add({ a: 'wheel', x: 0.47, y: 0.5, dy: -100, shot: 1.2 });
  tool('pen', 0.3); color('#ff3b30');
  drag(line([0.455, 0.46], [0.50, 0.44], 6).concat(line([0.50, 0.44], [0.485, 0.47], 4)), 4, true, 1.2);
  click('#zoomFit', 1.4);

  // ---------------------------------------------------------------- 6. select
  cap('描いたものは、あとから選んで移動・変形・色変更ができます');
  tool('select', 0.5);
  drag(line([0.67, 0.59], [0.70, 0.50], 8), 4, false, 0.8);
  color('#ffffff');
  hold(1.6);
  click('#undo', 0.3);
  click('#undo', 1.0);

  // ---------------------------------------------------------------- 7. export
  cap('フレーム番号・タイムコード・日時は、チェックで画像に入れられます');
  click('#optCapTime', 0.9);
  click('#optCapDate', 1.8);
  cap('「一覧を書き出し」で、全指示の画像と一覧ページを先方へ渡せます');
  add({ a: 'cursor', sel: '#exportSheet', shot: 3.0 });

  // ---------------------------------------------------------------- 8. end
  add({ a: 'card', html: '<h1>Tegaki <small>v1.1.0</small></h1>' +
    '<ul><li>レイヤーを作らず、指示はプロジェクトの隣に保存</li>' +
    '<li>「AEに表示」で、ガイドレイヤー 1 枚として AE のビューアにも</li>' +
    '<li>PNG・透過 PNG・一覧ページの書き出し</li>' +
    '<li>日本語 / 英語</li></ul>', shot: 5 });

  root.DEMO_STEPS = S;
  if (typeof module !== 'undefined') { module.exports = S; }
}(typeof window !== 'undefined' ? window : this));
