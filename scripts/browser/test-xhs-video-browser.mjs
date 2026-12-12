import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
const {chromium} = await import(pathToFileURL(process.env.PDF_VIEWER_PLAYWRIGHT).href);

const browser = await chromium.launch({headless:true, executablePath:process.env.PDF_VIEWER_CHROME});
try {
  const page = await browser.newPage({viewport:{width:850,height:600}});
  await page.route('https://www.xiaohongshu.com/**', route => route.fulfill({contentType:'text/html',body:`
    <!doctype html><html dark><style>
      body{margin:0;background:#111}
      .note-slider{display:flex;gap:20px;margin:30px}
      .swiper-slide{position:relative;width:340px;height:420px;background:white}
      .note-slider-img,.xgplayer, video{width:100%;height:100%;object-fit:fill}
      .xgplayer{position:absolute;inset:0;background:black}
      .xgplayer-start{position:absolute;left:12px;top:12px}
    </style><div id="noteContainer"><div class="note-slider xhs-slider-container">
      <div id="reused" class="swiper-slide swiper-slide-active" data-swiper-slide-index="0"><div class="note-slider-img"><img id="poster" src="https://sns-webpic-qc.xhscdn.com/fixture/a.svg"></div></div>
      <div id="static" class="swiper-slide" data-swiper-slide-index="1"><div class="note-slider-img"><img id="text-card" src="https://sns-webpic-qc.xhscdn.com/fixture/b.svg"></div></div>
    </div></div>`}));
  const pattern = Array.from({length:120},(_,index) =>
    `<rect x="${20+30*(index%10)}" y="${25+30*Math.floor(index/10)}" width="15" height="11" fill="#222"/>`).join('');
  await page.route('https://sns-webpic-qc.xhscdn.com/**', route => route.fulfill({
    contentType:'image/svg+xml',headers:{'Access-Control-Allow-Origin':'*'},
    body:`<svg xmlns="http://www.w3.org/2000/svg" width="340" height="420"><rect width="100%" height="100%" fill="white"/>${pattern}</svg>`
  }));
  await page.goto('https://www.xiaohongshu.com/explore/fixture');
  for (const filename of ['shared/image-reading-surface','xhs-image-dark-mode/xhs-image-dark-mode-runtime']) {
    await page.addScriptTag({content:await readFile(`extension/content/${filename}.js`, 'utf8')});
  }
  await page.evaluate(() => {
    window.runtime = globalThis[Symbol.for('cosmic-gemini.xhs-image-dark-mode.runtime')];
    const {token} = runtime;
    runtime.onConfigure({detail:JSON.stringify({token,config:{active:true,overrideDarkMode:true}})});
  });
  await page.waitForFunction(() => ['#poster','#text-card'].every(id => runtime.records.get(document.querySelector(id))?.darkened));
  await page.evaluate(() => runtime.concealImage(runtime.records.get(document.querySelector('#poster'))));

  const beforeObservers = await page.evaluate(() => {
    const player = document.createElement('div');
    player.className = 'xgplayer';
    player.innerHTML = '<button class="xgplayer-start">Play</button>';
    // The player is mounted first, and creates its native <video> on click.
    document.querySelector('#reused').append(player);
    player.querySelector('button').onclick = async () => {
      const canvas = document.createElement('canvas');
      canvas.width=160;canvas.height=140;
      const drawing = canvas.getContext('2d');
      drawing.fillStyle='#ed7c27';drawing.fillRect(0,0,160,140);
      const stream=canvas.captureStream(10);
      const video = document.createElement('video');
      video.muted=true;video.playsInline=true;
      video.srcObject=stream;
      player.prepend(video);
      await video.play();
      requestAnimationFrame(() => drawing.fillRect(0,0,160,140));
    };
    return getComputedStyle(player.parentElement).filter;
  });
  assert.equal(beforeObservers, 'none', 'a player is exempt as soon as it is mounted');
  await page.locator('.xgplayer-start').click();
  await page.waitForFunction(() => {
    const video=document.querySelector('video');
    return video?.readyState >= 2 && !video.paused;
  });
  const frame = await page.screenshot({clip:{x:100,y:130,width:1,height:1}});
  const rgb = await page.evaluate(async png => {
    const bitmap = await createImageBitmap(new Blob([new Uint8Array(png)],{type:'image/png'}));
    const context = new OffscreenCanvas(1,1).getContext('2d');
    context.drawImage(bitmap,0,0);
    bitmap.close();
    return [...context.getImageData(0,0,1,1).data].slice(0,3);
  },[...frame]);
  assert.ok(rgb[0]>190 && rgb[1]>70 && rgb[2]<85, `a playing video must display its own pixels, got ${rgb}`);
  assert.equal(await page.locator('#reused').evaluate(slide =>
    getComputedStyle(slide).filter==='none' && getComputedStyle(slide).opacity==='1'
    && !runtime.records.has(slide.querySelector('img'))), true);
  assert.equal(await page.locator('#static').evaluate(slide => getComputedStyle(slide).filter!=='none'), true);
  await page.locator('.xgplayer').evaluate(player => {
    player.querySelector('video').srcObject.getTracks().forEach(track=>track.stop());
    player.remove();
  });
  await page.waitForFunction(() => runtime.records.get(document.querySelector('#poster'))?.darkened);
  const pending = await page.locator('#reused').evaluate(slide => {
    const record = runtime.records.get(slide.querySelector('img'));
    record.result = null;
    runtime.holdUnclassifiedPreview(record);
    const before = getComputedStyle(slide).opacity;
    slide.append(document.createElement('video'));
    return [before, getComputedStyle(slide).opacity];
  });
  assert.deepEqual(pending, ['0','1'], 'a native video cancels the visual hold before mutation callbacks run');
  await page.waitForFunction(() => !runtime.records.has(document.querySelector('#poster'))
    && !document.querySelector('#reused').classList.contains('cg-xhs-image-pending'));
  console.log('XHS video retains its colors and visibility when a darkened, hidden, or pending slide acquires a player.');

} finally {
  await browser.close();
}
