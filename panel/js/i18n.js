/*
 * Tegaki - English texts.
 * The panel is written in Japanese; when After Effects runs in any other
 * language, each text is looked up here (key = the Japanese text, {0} {1} are
 * filled in by the panel). A text without an entry stays Japanese.
 */
window.TEGAKI_EN = {
  // ---- toolbar
  '選択 (V)　クリックで選ぶ／何もない所からドラッグして囲むと複数選択（Shift で追加）／ドラッグで移動／四角いハンドルで変形／色・太さを変更／Delete で削除／Ctrl+A で全選択':
    'Select (V) - click to pick, drag from an empty spot to box-select several (Shift adds), drag to move, square handles to reshape, change colour / size, Delete to remove, Ctrl+A selects all',
  'ペン (B)': 'Pen (B)',
  'マーカー (M)': 'Highlighter (M)',
  '矢印 (A)': 'Arrow (A)',
  '四角 (R)': 'Rectangle (R)',
  '丸 (O)': 'Ellipse (O)',
  '文字 (T)　クリックで入力／既存の文字はドラッグで移動': 'Text (T) - click to type, drag existing text to move it',
  '消しゴム (E)　なぞった線を消す': 'Eraser (E) - rub over a stroke to remove it',
  '赤': 'Red', '黄': 'Yellow', '緑': 'Green', '青': 'Blue', '白': 'White', '黒': 'Black',
  '好きな色': 'Custom colour',
  '太さ / 文字サイズ': 'Stroke width / text size',
  '元に戻す (Ctrl+Z)': 'Undo (Ctrl+Z)',
  'やり直す (Ctrl+Shift+Z)': 'Redo (Ctrl+Shift+Z)',
  'このフレームの指示を全部消す': 'Clear the note on this frame',
  '縮小 (-)': 'Zoom out (-)',
  '全体表示に戻す (0)　ホイールで拡大縮小／Space+ドラッグ か 中ボタンドラッグで移動':
    'Fit to panel (0) - wheel to zoom, Space+drag or middle-button drag to pan',
  '拡大 (+)': 'Zoom in (+)',

  // ---- memo / timeline
  'このフレームへのメモ（タイムラインのマーカー名にもなります）': 'Comment for this frame (also used as the marker name in the timeline)',
  'この指示を対応済みにする（もう一度押すと未対応に戻る）': 'Mark this note as done (press again to reopen it)',
  '✓ 済': '✓ Done',
  '前の指示へ ( [ )': 'Previous note ( [ )',
  '次の指示へ ( ] )': 'Next note ( ] )',

  // ---- options
  'いまのフレームの絵を取り直す': 'Grab the picture of the current frame again',
  'フレームを移動したら自動で絵を取り直す': 'Grab the picture automatically whenever the frame changes',
  '自動更新': 'Auto refresh',
  '指示のあるフレームにコンポマーカーを置く（AE の J / K キーでも移動できます）':
    'Put a comp marker on every frame that has a note (J / K in AE then jump between them)',
  'マーカー': 'Markers',
  'タイムライン・前後ジャンプ・「全指示を書き出し」を、まだ対応していない指示だけにする':
    'Limit the timeline, previous / next and "Export all notes" to notes that are not done yet',
  '未対応のみ': 'Open only',
  '指示を AE のビューアにも自動で表示します。ガイドレイヤー 1 枚だけ追加され、各指示は次の指示か、自分で打った次のマーカーまで表示されます（最終レンダリングには出ません）':
    'Also show the notes in the AE viewer. Adds a single guide layer; each note stays visible until the next note or your next marker (never part of the final render)',
  'AEに表示': 'Show in AE',
  'このフレームの指示（描き込みとメモ）を消す。Ctrl+Z で戻せます': 'Delete the note on this frame (drawing and comment). Ctrl+Z brings it back',
  '指示を削除': 'Delete note',
  'このコンポの指示をすべて消す（パネルが置いたマーカーと AE 表示も消えます。自分で打ったマーカーは残ります）':
    'Delete every note of this comp (also the markers and the AE layer this panel made; your own markers stay)',
  '全指示を削除': 'Delete all notes',

  // ---- display / export row
  '表示': 'Show',
  'フレーム番号': 'Frame',
  'タイムコード': 'Timecode',
  '日時': 'Date',
  'フレーム番号を絵の左下に表示し、書き出す画像にも入れる（絵の左下と、下の帯）':
    'Show the frame number at the bottom left of the picture, and put it into exported images (in the picture and in the caption strip)',
  'タイムコード（時:分:秒:フレーム）を絵の左下に表示し、書き出す画像にも入れる（絵の左下と、下の帯）':
    'Show the timecode (h:m:s:f) at the bottom left of the picture, and put it into exported images (in the picture and in the caption strip)',
  'いまの日時を絵の左下に表示し、書き出す画像にも入れる（絵の左下と、下の帯）':
    'Show the current date and time at the bottom left of the picture, and put it into exported images (in the picture and in the caption strip)',
  '書き出し': 'Export',
  '透過PNG': 'Transparent PNG',
  '背景なし（描き込みだけ・コンポと同じサイズ）で書き出す。他の素材に重ねられます。帯は付かないので、フレーム番号・タイムコード・日時も入りません':
    'Export without the picture (drawing only, same size as the comp) so it can be laid over other footage. No caption strip, so no frame number, timecode or date either',
  'このフレームを書き出し': 'Export this frame',
  'いま表示しているフレーム 1 枚を PNG で書き出す': 'Export the frame you are looking at as one PNG',
  '全指示を書き出し': 'Export all notes',
  'このコンポで指示のあるフレームを全部 PNG で書き出す（「未対応のみ」がオンなら未対応だけ）':
    'Export every frame of this comp that has a note as PNG (only the open ones when "Open only" is on)',

  // ---- stage
  'コンポジションを開くと、ここに現在のフレームが表示されます': 'Open a composition and its current frame appears here',
  'このパネルは After Effects の中で開いてください': 'Open this panel inside After Effects',
  'プロジェクトが未保存です。保存すると、指示も同じフォルダに保存されます。':
    'This project has not been saved yet. Save it and the notes are saved in the same folder.',
  '指示ファイルを読めませんでした。元のファイルは {0} として残してあります（バックアップは {1}_notes/backup）。':
    'The notes file could not be read. It was kept as {0} (backups are in {1}_notes/backup).',

  // ---- messages
  '{0} に失敗しました': '{0} failed',
  '指示': 'Note',
  '✓済': '✓ done',
  '保存済み': 'Saved',
  '保存失敗': 'Save failed',
  '保存中…': 'Saving…',
  '未保存（プロジェクトを保存してください）': 'Not saved (save the project first)',
  '指示の保存に失敗: {0}': 'Could not save the notes: {0}',
  'AE への表示に失敗: {0}': 'Could not show the notes in AE: {0}',
  'フレームの取得がタイムアウトしました': 'timed out while waiting for the frame',
  'フレームを取得できません: {0}': 'Could not get the frame: {0}',
  'このフレームの絵を取得中です…': 'Getting the picture of this frame…',
  '未対応 {0} / 全 {1}': 'open {0} / total {1}',
  '「{0}」の指示 {1} 件をすべて削除します。\n（自分で打ったマーカーは残ります。この操作は取り消せません）':
    'Delete all {1} notes of "{0}"?\n(Your own markers stay. This cannot be undone.)',
  '{0} 件の指示を削除しました': 'Deleted {0} notes',
  '（バックアップ: _notes/backup）': ' (backup: _notes/backup)',
  '画像を読めません': 'could not read the image',
  '透過 PNG にする描き込みがありません': 'There is no drawing to export as a transparent PNG',
  '書き出し中… {0} / {1}': 'Exporting… {0} / {1}',
  '{0} 枚を書き出しました: {1}': 'Exported {0} image(s): {1}',
  '書き出しに失敗: {0}': 'Export failed: {0}',
  'Node.js が無効のため、保存とフレーム表示ができません': 'Node.js is disabled, so saving and the frame picture are unavailable',

  // ---- length / copy / overview
  'この指示を何フレーム表示するか（「AEに表示」と、パネルの薄い表示に効きます）。空欄＝次の指示か自分のマーカーまで／1＝このフレームだけ':
    'How many frames this note shows for (used by "Show in AE" and the faint reminder in the panel). Empty = until the next note or your next marker, 1 = this frame only',
  '次まで': 'to next',
  'このフレームの指示をコピー (Ctrl+C)。選択ツールで何か選んでいる時はそれだけ。Ctrl+X で切り取り（＝移動）':
    'Copy the note of this frame (Ctrl+C); with the select tool, just the selected item. Ctrl+X cuts (= move)',
  'コピー': 'Copy',
  'コピーした指示を今のフレームに貼り付け (Ctrl+V)。別のフレーム・別のコンポにも貼れます':
    'Paste the copied note onto the current frame (Ctrl+V); works on other frames and in other comps',
  '貼り付け': 'Paste',
  'コピーしました（別のフレームで貼り付けできます）': 'Copied (paste it on another frame)',
  '切り取りました（別のフレームで貼り付けできます）': 'Cut (paste it on another frame)',
  '全指示の画像と、それを 1 ページに並べた一覧（index.html）を書き出す。ブラウザで開けて、そこから PDF にも印刷できます':
    'Export the images of all notes plus one overview page (index.html). Opens in a browser, and prints to PDF from there',
  '一覧を書き出し': 'Export overview',
  '対応済み': 'Done',
  '未対応': 'Open',

  // ---- text outline / picture brightness
  '文字のまわりに、読みやすくするためのフチ（白い文字なら黒、黒い文字なら白）を付ける。外すと文字の色だけになります':
    'Put a contrast outline around text so it stays readable (black around light text, white around dark). Off = the text colour only',
  '文字のフチ': 'Text outline',
  '32bit のプロジェクトやリニア設定のプロジェクトでは、取り込んだ絵が暗くなるので明るく補正します。自動＝プロジェクトの設定を見て判断／補正する＝リニアとして強めに補正／補正しない＝そのまま':
    'In 32 bpc projects and in linear projects the grabbed picture comes out dark, so it is brightened. Auto = decided from the project settings / Brighten = treat as linear (stronger) / As is = untouched',
  '明るさ': 'Brightness',
  '絵': 'Picture',
  '自動': 'Auto',
  '補正する': 'Brighten',
  '補正しない': 'As is',

  // ---- export destination
  '書き出し先': 'Export to',
  '書き出し先: {0}': 'Export to: {0}',
  '既定': 'default',
  'クリックで変更': 'Click to change',
  '書き出し先を選ぶ。既定は、プロジェクトの隣の「プロジェクト名_notes」フォルダの中です':
    'Choose where exports go. By default: inside the "<project>_notes" folder next to the project',
  '書き出し先を既定（プロジェクトの隣の _notes フォルダ）に戻す': 'Back to the default export folder (the _notes folder next to the project)',

  // ---- import
  '別の場所にある指示ファイル（.aenotes.json）を選んで、このプロジェクトに読み込む。同じ名前のコンポに入ります':
    'Pick a notes file (.aenotes.json) from anywhere and bring its notes into this project; they go to the comps with the same name',
  '指示を読み込み': 'Import notes',
  '指示ファイルとして読めませんでした': 'That file could not be read as a notes file',
  'このプロジェクトに、同じ名前のコンポがありません: {0}': 'This project has no comp with the same name: {0}',
  '{0} 個のコンポに、指示 {1} 件を読み込みます。\n同じフレームにすでに指示がある場合は、読み込んだ内容に置き換わります。':
    'Import {1} notes into {0} comp(s)?\nA frame that already has a note gets the imported one instead.',
  '見つからないコンポ（読み込みません）: {0}': 'Comps not found (not imported): {0}',
  '{0} 件の指示を読み込みました': 'Imported {0} notes'
};
