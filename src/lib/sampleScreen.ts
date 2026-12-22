export function sampleScreen() {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext('2d');
  const stream = canvas.captureStream(2);
  function draw(step: number) {
    ctx.fillStyle = '#101c30';
    ctx.fillRect(0, 0, 960, 540);
    ctx.font = '24px monospace';
    ctx.fillStyle = '#8eacc9';
    ctx.fillText('users.sql    /    Sample workspace', 48, 62);
    ctx.fillStyle = '#81e8ca';
    ctx.fillText('SELECT id, name FROM users', 48, 160);
    ctx.fillText('ORDER BY id LIMIT 20 OFFSET 10000;', 48, 202);
    ctx.fillStyle = '#f3f7fc';
    ctx.fillText(step ? '20 rows returned in 810 ms' : 'Running query…', 48, 352);
  }
  draw(0);
  window.setTimeout(() => draw(1), 4000);
  return stream;
}
