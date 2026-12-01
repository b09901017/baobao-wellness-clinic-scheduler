// 在 staging 的 app 頁面裡畫一張假的「Abovee 預約清單」（有合併扣課／實際扣課病歷號／關係三欄），塞進相簿那個 input。
// 人名、病歷號一律是假的。用法（javascript_tool）：先貼這一支，再
//   await $abl([['確認前往','2026-12-22','10:00 - 11:00','測試先生甲','90000002','ILIB 60','','90000001','夫妻','正式課','點滴室2','','']], { from: '2026/12/22', to: '2026/12/22' })
window.$ablCols = ['預約狀態', '預約日期', '預約時段', '姓名', '病歷號', '課程', '合併扣課', '實際扣課病歷號', '關係', '預約來源', '診間', '服務資源', '取消原因'];
window.$ablDraw = async (rows, { from = '', to = '', header = true } = {}) => {
  const widths = [150, 160, 180, 170, 140, 170, 110, 180, 90, 120, 120, 120, 150];
  const xs = widths.reduce((a, w) => [...a, a[a.length - 1] + w], [20]);
  const W = xs[xs.length - 1] + 20, H = 200 + rows.length * 56 + 80;
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, W, H);
  x.fillStyle = '#222'; x.font = '20px sans-serif';
  let top = 30;
  if (header) {
    x.fillText(`預約日期(起)  ${from}        預約日期(訖)  ${to}`, 20, 36);
    x.fillStyle = '#e8eef5'; x.fillRect(10, 56, W - 20, 40);
    x.fillStyle = '#111'; x.font = 'bold 20px sans-serif';
    window.$ablCols.forEach((t, i) => x.fillText(t, xs[i], 84));
    top = 130;
  }
  x.font = '20px sans-serif'; x.fillStyle = '#111';
  rows.forEach((r, ri) => {
    const y = top + ri * 56; x.strokeStyle = '#ccc'; x.beginPath(); x.moveTo(10, y + 20); x.lineTo(W - 10, y + 20); x.stroke();
    r.forEach((t, i) => x.fillText(t, xs[i], y));
  });
  if (header) { x.fillStyle = '#555'; x.fillText(`${rows.length} 筆・第 1/1 頁`, 20, top + rows.length * 56 + 30); }
  const b = await new Promise((r) => c.toBlob(r, 'image/png'));
  const f = new File([b], 'fake-abovee.png', { type: 'image/png' });
  // 疊一層紙張漸層、轉 JPEG：幾乎全白的圖會被當成空白（photo.js 的 looksBlank）
  const bm = await createImageBitmap(f); const c2 = document.createElement('canvas'); c2.width = bm.width; c2.height = bm.height;
  const y = c2.getContext('2d'); y.drawImage(bm, 0, 0); y.globalCompositeOperation = 'multiply';
  const g = y.createLinearGradient(0, 0, c2.width, c2.height); g.addColorStop(0, '#f8f5ee'); g.addColorStop(1, '#d9d4c6');
  y.fillStyle = g; y.fillRect(0, 0, c2.width, c2.height);
  const b2 = await new Promise((r) => c2.toBlob(r, 'image/jpeg', 0.92));
  return new File([b2], 'fake-abovee.jpg', { type: 'image/jpeg' });
};
window.$abl = async (rows, opts, sel = '[data-cam-album-input]') => {
  const f = await window.$ablDraw(rows, opts);
  const input = document.querySelector(sel);
  if (!input) return 'no input';
  const dt = new DataTransfer(); dt.items.add(f); input.files = dt.files;
  input.dispatchEvent(new Event('change', { bubbles: true }));
  return 'fed ' + f.size;
};
