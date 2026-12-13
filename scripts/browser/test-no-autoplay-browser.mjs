// Native media controls and NS/NA combinations in a disposable Chrome profile.
import assert from 'node:assert/strict';
import {access,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

const {chromium}=await import(pathToFileURL(process.env.PDF_VIEWER_PLAYWRIGHT).href);
const folder=await mkdtemp(join(tmpdir(),'cg-no-autoplay-'));
const artifacts=resolve('test-dist/no-autoplay');
await mkdir(artifacts,{recursive:true});
const context=await chromium.launchPersistentContext(join(folder,'profile'),{
  executablePath:process.env.PDF_VIEWER_CHROME,headless:true,viewport:{width:1100,height:850},
  ignoreDefaultArgs:['--disable-extensions'],args:['--enable-unsafe-extension-debugging']
});
context.setDefaultTimeout(10000);
const errors=[];
context.on('page',page=>page.on('pageerror',error=>errors.push(error.message)));
const naKey='cosmic-gemini.no-autoplay.runtime',nsKey='cosmic-gemini.native-scroll.runtime';
try {
  const sample=join(artifacts,'native.webm');
  try {await access(sample);} catch {
    const generator=await context.newPage();
    const bytes=await generator.evaluate(async()=>{
      const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
      const ctx=canvas.getContext('2d'),stream=canvas.captureStream(10);
      const recorder=new MediaRecorder(stream,{mimeType:'video/webm;codecs=vp8'}),chunks=[];
      recorder.ondataavailable=event=>chunks.push(event.data);
      const stopped=new Promise(resolve=>recorder.onstop=resolve);
      recorder.start();
      for(let i=0;i<12;i++){
        ctx.fillStyle=i%2?'#336699':'#6699cc';ctx.fillRect(0,0,320,180);
        await new Promise(resolve=>setTimeout(resolve,100));
      }
      recorder.stop();await stopped;stream.getTracks().forEach(track=>track.stop());
      return Array.from(new Uint8Array(await new Blob(chunks).arrayBuffer()));
    });
    await writeFile(sample,Buffer.from(bytes));await generator.close();
  }
  const videoBytes=await readFile(sample);
  // A one-second silent PCM fixture, constructed in RAM.
  const audioBytes=Buffer.alloc(44+16000);
  audioBytes.write('RIFF');audioBytes.writeUInt32LE(audioBytes.length-8,4);audioBytes.write('WAVEfmt ',8);
  audioBytes.writeUInt32LE(16,16);audioBytes.writeUInt16LE(1,20);audioBytes.writeUInt16LE(1,22);
  audioBytes.writeUInt32LE(8000,24);audioBytes.writeUInt32LE(16000,28);
  audioBytes.writeUInt16LE(2,32);audioBytes.writeUInt16LE(16,34);audioBytes.write('data',36);audioBytes.writeUInt32LE(16000,40);
  await context.route(/^https:\/\/(?:media-controls\.test|www\.xiaohongshu\.com)\//,route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/clip.webm')return route.fulfill({contentType:'video/webm',body:videoBytes});
    if(path==='/sound.wav')return route.fulfill({contentType:'audio/wav',body:audioBytes});
    if(path==='/manual-entry-points'){
      const variant=new URL(route.request().url()).searchParams.get('variant');
      const custom=variant==='custom-aria';
      const nativeAudio=variant==='native-audio';
      const iconAudio=variant==='icon-audio';
      const local=variant==='local';
      const strip=variant==='control-strip';
      const wrapper=variant.startsWith('controlled-wrapper');
      const target=nativeAudio?'<audio id="target" src="/sound.wav" controls autoplay muted loop></audio>':iconAudio?'':
        `<video id="target" src="/clip.webm" ${variant==='controlled'||wrapper?'':'controls'} muted loop ${strip?'':'hidden'}></video>`;
      const control=nativeAudio?'':iconAudio?'<button id="trigger" data-action="listen">▶</button>':custom?
        '<a href="/details"><media-play-control id="trigger" aria-label="Play video" aria-controls="target">▶</media-play-control></a>':
        `<button id="trigger" ${local||strip?'':`aria-controls="${wrapper?'player':'target'}"`}>Play video</button>`;
      const player=strip?`<div><section>${control}<video id="companion" src="/clip.webm" controls muted hidden></video></section>${target}</div>`:
        `<section>${control}${local?target:''}</section>`;
      return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Manual media entry points</title>
        <style>video{width:240px;height:140px}video[hidden]{display:none}media-play-control{display:inline-block;padding:8px}</style>
        <main>${player}<video id="other" src="/clip.webm" controls muted loop></video></main>
        ${local||strip?'':wrapper?`<div id="player">${target}</div>`:target}
        <script>
          const variant=${JSON.stringify(variant)};
          const attempt=async media=>{try{await media.play();return 'played';}catch(error){return error.name;}};
          window.attemptTarget=()=>attempt(document.querySelector('#target'));
          const trigger=document.querySelector('#trigger');
          if(trigger)trigger.onclick=event=>{
            event.preventDefault();
            setTimeout(async()=>{
              window.neighborRequest=attempt(document.querySelector('#other'));
              if(variant==='control-strip')window.companionRequest=attempt(document.querySelector('#companion'));
              let media=document.querySelector('#target');
              if(variant==='aria-replace'&&media){
                const replacement=media.cloneNode();media.replaceWith(replacement);media=replacement;
              }
              if(variant==='controlled-wrapper-replace'&&media){
                const player=document.querySelector('#player');
                const replacement=player.cloneNode(true);player.replaceWith(replacement);media=replacement.querySelector('video');
              }
              if(variant==='icon-audio'){media=new Audio('/sound.wav');media.muted=true;media.loop=true;}
              window.selectedMedia=media;
              window.playResult=media?await attempt(media):'missing';
              if(playResult==='played')media.hidden=false;
            },120);
          };
        </script>`});
    }
    if(path==='/persistent-player')return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Retained video player fixture</title>
      <style>video{display:block;width:320px;height:180px}video[hidden]{display:none}xg-start{display:block;width:100px;cursor:pointer}</style>
      <main id="listing">
        <div id="selected" class="xgplayer"><xg-start class="xgplayer-start">▶</xg-start></div>
        <div id="adjacent" class="xgplayer"></div>
      </main>
      <video id="native" src="/clip.webm" controls muted loop autoplay></video>
      <video id="passive" src="/clip.webm" muted loop autoplay></video>
      <script>
        const preparation=new URLSearchParams(location.search).get('prepare');
        window.attempt=async video=>{try{await video.play();return 'played';}catch(error){return error.name;}};
        function create(root, hidden) {
          const video=document.createElement('video');
          video.src='/clip.webm';video.muted=true;video.loop=true;video.hidden=hidden;
          root.append(video);return video;
        }
        window.mount=async()=>{
          window.selectedVideo=create(document.querySelector('#selected'),preparation!=='direct-reload');
          window.adjacentVideo=create(document.querySelector('#adjacent'),false);
          const control=preparation==='direct-reload'?selectedVideo:document.querySelector('xg-start');
          control.onclick=start;
          window.automatic=await attempt(selectedVideo);
        };
        function start(){setTimeout(async()=>{
          window.adjacentAttempt=attempt(adjacentVideo);
          if(preparation.endsWith('reload')){
            selectedVideo.hidden=true;
            const emptied=new Promise(resolve=>selectedVideo.addEventListener('emptied',resolve,{once:true}));
            selectedVideo.src='/clip.webm?selected';selectedVideo.load();
            await emptied;
          }else if(preparation==='replace'){
            const parent=selectedVideo.parentElement;
            selectedVideo.remove();
            const audio=new Audio('/sound.wav');audio.muted=true;parent.append(audio);
            window.hiddenAudio=await attempt(audio);audio.remove();
            selectedVideo=create(parent,true);
          }
          window.manual=await attempt(selectedVideo);
          if(manual==='played')selectedVideo.hidden=false;
        },120);}
      </script>`});
    if(path==='/pronunciation')return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Pronunciation playback fixture</title>
      <style>button{font:16px system-ui;margin:8px}video{width:160px;height:90px}</style>
      <section><button id="listen" aria-label="Listen to pronunciation">&#128264;</button><video id="animation" src="/clip.webm" muted></video></section>
      <button id="hear">Hear pronunciation</button><button id="ordinary">Ordinary action</button>
      <button id="missing" aria-controls="missing-audio">Listen</button>
      <script>
      window.attempt=async media=>{try{await media.play();return 'played';}catch(error){return error.name;}};
      window.speech=new Audio('/sound.wav');window.unrelated=new Audio('/sound.wav');
      speech.loop=true;unrelated.loop=true;
      listen.onclick=()=>{
        window.manualResult=attempt(speech);
        window.otherResult=attempt(unrelated);
      };
      hear.onclick=()=>setTimeout(()=>{window.lateSpeech=new Audio('/sound.wav');window.manualResult=attempt(lateSpeech);},250);
      ordinary.onclick=()=>{window.otherResult=attempt(new Audio('/sound.wav'));};
      missing.onclick=()=>{window.otherResult=attempt(new Audio('/sound.wav'));};
      </script>`});
    if(path==='/intent-frame')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Embedded media fixture</title><iframe src="/surface-lazy" style="width:800px;height:600px"></iframe>'});
    if(path.startsWith('/intent-'))return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Scoped media controls fixture</title>
      <style>video{display:block;width:320px;height:180px}button{font:16px system-ui;margin:8px}</style>
      <video id="other" src="/clip.webm" muted loop></video><div id="host"></div>
      <script>
      const shadow=${path==='/intent-shadow'},audio=${path==='/intent-audio'||path==='/intent-audio-local'},lazy=${path==='/intent-lazy'||path==='/intent-audio'};
      const root=shadow?document.querySelector('#host').attachShadow({mode:'open'}):document.querySelector('#host');
      root.innerHTML='<span id="caption">Play media</span><button id="trigger" aria-controls="target" aria-labelledby="caption">▶</button><div id="slot"></div>';
      function create(){const media=document.createElement(audio?'audio':'video');media.id='target';media.src=audio?'/sound.wav':'/clip.webm';media.muted=true;media.loop=true;
        media.style.cssText=audio?'display:none':'display:block;width:320px;height:180px';root.querySelector('#slot').append(media);window.targetMedia=media;return media;}
      if(!lazy)create();
      ${path==='/intent-audio-local'?"root.querySelector('#trigger').removeAttribute('aria-controls');root.querySelector('#caption').textContent='Listen to audio';":''}
      root.querySelector('#trigger').onclick=()=>setTimeout(async()=>{try{await (window.targetMedia||create()).play();}catch(error){window.intentError=error.name;}},lazy?2100:0);
      </script>`});
    if(path.startsWith('/shadow-cover'))return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Shadow media fixture</title>
      <style>
        #player{position:relative;width:320px;height:180px}
        x-video{display:block;width:320px;height:180px}
        #cover{position:absolute;inset:0;display:grid;place-items:center;background:#3458;cursor:pointer}
      </style>
      <button id="toolbar" aria-controls="target">Play video</button>
      <div id="cluster"><div id="player"><x-video id="target" poster="/preview"><button id="cover" slot="poster">▶</button></x-video></div></div>
      <x-video id="other"></x-video>
      <script>
        const closed=${path==='/shadow-cover-closed'||path==='/shadow-cover-internal'};
        const hidden=${path==='/shadow-cover-hidden'},internal=${path==='/shadow-cover-internal'};
        const ambiguous=${path==='/shadow-cover-ambiguous'},named=${path==='/shadow-cover-named'};
        function createPlayer(host, mode){
          const root=host.attachShadow({mode});
          root.innerHTML='<style>:host{position:relative}video{display:block;width:100%;height:100%}</style>'
            +'<slot name="poster"></slot><x-media></x-media>';
          const mediaHost=root.querySelector('x-media');
          const mediaRoot=mediaHost.attachShadow({mode});
          mediaRoot.innerHTML='<style>:host{display:block;width:100%;height:100%}video{width:100%;height:100%}</style>';
          return {root,mediaRoot};
        }
        const target=createPlayer(document.querySelector('#target'),closed?'closed':'open');
        const otherRoot=createPlayer(document.querySelector('#other'),'open');
        function createVideo(root){
          const video=document.createElement('video');video.src='/clip.webm';video.muted=true;video.loop=true;
          root.append(video);return video;
        }
        window.otherVideo=createVideo(named?document.querySelector('#cluster'):otherRoot.mediaRoot);
        window.attempt=async media=>{try{await media.play();return 'played';}catch(error){return error.name;}};
        const cover=document.querySelector('#cover');
        if(internal||named){cover.removeAttribute('slot');cover.style.cssText='position:absolute;inset:0;z-index:1';target.root.append(cover);}
        if(named)cover.setAttribute('aria-label','Play video');
        cover.onclick=document.querySelector('#toolbar').onclick=()=>setTimeout(async()=>{
          window.video=createVideo(target.mediaRoot);video.hidden=hidden;
          if(ambiguous)createVideo(target.mediaRoot);
          window.result=await attempt(video);
          if(result==='played'){cover.remove();video.hidden=false;}
        },100);
      </script>`});
    if(path.startsWith('/surface'))return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Media surface fixture</title>
      <style>#frame{position:relative;width:640px;height:360px}video{width:100%;height:100%}#cover{position:absolute;inset:0;display:grid;place-items:center;background:#3458;cursor:pointer}#other{display:none}</style>
      <div id="frame"><div id="cover">▶</div></div><video id="other" src="/clip.webm" muted></video>
      <script>
      function createMedia(){
        const media=document.createElement('video');media.id='video';media.src='/clip.webm';media.muted=true;media.loop=true;
        document.querySelector('#frame').prepend(media);return media;
      }
      ${path==='/surface'?'createMedia();':''}
      document.querySelector('#cover').onclick=async()=>{
        try{await (document.querySelector('#video')||createMedia()).play();document.querySelector('#cover').remove();}
        catch(error){window.surfaceError=error.name;}
      };
      </script>`});
    return route.fulfill({contentType:'text/html',body:`<!doctype html><title>Native media controls fixture</title>
      <style>body{font:16px system-ui;margin:20px}video{display:block;width:640px;height:360px}button{font:inherit;margin:8px}#other{display:none}</style>
      <button id="unrelated">Ordinary action</button><button id="fullscreen">Full screen</button>
      <button id="listen">Listen</button>
      <div id="player"><video id="video" src="/clip.webm" controls muted loop></video>
      <button id="custom" class="videoPlayButton">Play video</button><button id="delayed" class="videoResumeButton">Resume video</button></div>
      <video id="other" src="/clip.webm" muted loop></video><audio id="audio" src="/sound.wav" controls loop></audio>
      <script>
      const video=document.querySelector('#video');
      custom.onclick=()=>video.play().catch(e=>{window.customError=e.name});
      delayed.onclick=()=>setTimeout(()=>video.play().catch(e=>{window.customError=e.name}),2100);
      fullscreen.onclick=()=>video.requestFullscreen();
      </script>`});
  });
  const loader=await context.browser().newBrowserCDPSession();
  const {id}=await loader.send('Extensions.loadUnpacked',{path:resolve('extension')});
  const settings=await context.newPage();await settings.goto(`chrome-extension://${id}/settings/no-autoplay.html`);
  const command=async message=>{
    const reply=await settings.evaluate(message=>chrome.runtime.sendMessage(message),message);
    assert.equal(reply.ok,true,reply.error);
  };
  const setMode=(featureId,behavior)=>command({type:'UI_SET_BEHAVIOR_RULE',featureId,rule:'media-controls.test',behavior});
  const page=await context.newPage(),cdp=await context.newCDPSession(page);
  const nativeButton=async(mediaId,pseudo='-webkit-media-controls-play-button')=>{
    // QA-only UA-tree inspection: production code uses public media/focus APIs.
    const tree=await cdp.send('DOM.getDocument',{depth:-1,pierce:true});
    const children=n=>[...(n.children||[]),...(n.shadowRoots||[])];
    const attrs=n=>Object.fromEntries(Array.from({length:(n.attributes?.length||0)/2},(_,i)=>n.attributes.slice(i*2,i*2+2)));
    const find=(node,predicate)=>predicate(node)?node:children(node).map(n=>find(n,predicate)).find(Boolean);
    const media=find(tree.root,n=>attrs(n).id===mediaId);
    assert.ok(media,'media node exists');
    const button=find(media,n=>attrs(n).pseudo===pseudo&&!String(attrs(n).style).includes('display: none'));
    assert.ok(button,'native control exists');
    const {model}=await cdp.send('DOM.getBoxModel',{nodeId:button.nodeId});
    const box=model.border;
    await page.mouse.click((box[0]+box[4])/2,(box[1]+box[5])/2);
  };
  const isPlaying=mediaId=>page.waitForFunction(id=>!document.getElementById(id).paused,mediaId);
  const isPaused=mediaId=>page.waitForFunction(id=>document.getElementById(id).paused,mediaId);
  const expireIntent=()=>page.evaluate(key=>{
    const runtime=window[Symbol.for(key)];if(!runtime)return;
    runtime.userIntentUntil=-1;runtime.mediaIntent=new WeakMap();runtime.playerIntent=new WeakMap();
  },naKey);
  const manualFailures=[];
  for(const mode of ['standard','enhanced']){
    await setMode('noAutoplay',mode);
    for(const variant of ['native-audio','local','control-strip','aria-replace','custom-aria','controlled','controlled-wrapper','controlled-wrapper-replace','icon-audio']){
      await page.goto('https://media-controls.test/manual-entry-points?variant='+variant);
      await page.waitForFunction(({key,mode})=>window[Symbol.for(key)]?.active&&window[Symbol.for(key)].mode===mode,{key:naKey,mode});
      try {
        if(variant==='native-audio'){
          assert.equal(await page.locator('#target').count(),1,'native audio controls remain mounted');
          assert.equal(await page.locator('#target').evaluate(audio=>audio.paused),true,'native audio autoplay remains blocked');
          await nativeButton('target');
          await page.waitForFunction(()=>document.querySelector('#target')?.currentTime>0,{},{timeout:2500});
        }else{
          if(variant!=='icon-audio')assert.equal(await page.evaluate(()=>attemptTarget()),'NotAllowedError','the presence of a control cannot authorize autoplay');
          await page.locator('#trigger').click();
          await page.waitForFunction(()=>window.playResult,{},{timeout:2500});
          assert.deepEqual(await page.evaluate(async()=>[playResult,await neighborRequest]),['played','NotAllowedError']);
          if(variant==='control-strip')assert.equal(await page.evaluate(()=>companionRequest),'NotAllowedError');
          await page.waitForFunction(()=>selectedMedia?.currentTime>0,{},{timeout:2500});
        }
      }catch(error){manualFailures.push(`${mode} / ${variant}: ${error.message}`);}
    }
  }
  assert.deepEqual(manualFailures,[],'native and custom controls allow only the selected media to start');
  console.log('PASS: native audio, hidden local video, ARIA replacements, custom controls, and icon-only pronunciation in both modes.');
  await command({type:'UI_SET_XHS_IMAGE_DARK_MODE_SETTING',name:'overrideDarkMode',value:true});
  async function checkPlayer(mode,preparation,{imageDark,keyboard}){
    await page.goto('https://www.xiaohongshu.com/persistent-player?prepare='+preparation);
    await page.waitForFunction(({key,mode,imageDark,keyboard})=>window[Symbol.for(key)]?.active&&window[Symbol.for(key)].mode===mode
      &&!!window[Symbol.for('cosmic-gemini.xhs-image-dark-mode.runtime')]?.processing===imageDark
      &&!!window[Symbol.for('cosmic-gemini.xhs-navigation.runtime')]?.enabled===keyboard,{key:naKey,mode,imageDark,keyboard});
    await page.evaluate(()=>mount());
    assert.equal(await page.evaluate(()=>automatic),'NotAllowedError');
    assert.equal(await page.evaluate(()=>selectedVideo.isConnected),true,mode+' retains the underlying player');
    if(preparation.endsWith('reload'))await page.waitForFunction(()=>selectedVideo.readyState>=2);
    await page.locator(preparation==='direct-reload'?'#selected video':'xg-start').click();
    await page.waitForFunction(()=>window.manual);
    assert.equal(await page.evaluate(()=>manual),'played',mode+' starts after a user click with '+preparation);
    assert.equal(await page.evaluate(()=>adjacentAttempt),'NotAllowedError','a waiting player cannot allow its neighbor to autoplay');
    if(preparation==='replace')assert.equal(await page.evaluate(()=>hiddenAudio),'NotAllowedError','a waiting video cannot start hidden audio');
    await page.waitForFunction(()=>selectedVideo.currentTime>0&&!selectedVideo.paused);
    assert.equal(await page.locator('#selected video').isVisible(),true);
    const hasVideoFrame=await page.locator('#selected video').evaluate(video=>{
      for(let node=video;node;node=node.parentElement){
        const style=getComputedStyle(node);
        if(style.visibility!=='visible'||Number(style.opacity)===0||style.filter!=='none')return false;
      }
      const canvas=document.createElement('canvas');canvas.width=canvas.height=1;
      const context=canvas.getContext('2d');
      context.drawImage(video,0,0,1,1);
      const [red,green,blue,alpha]=context.getImageData(0,0,1,1).data;
      return alpha===255&&blue>green&&green>red&&red>30;
    });
    assert.equal(hasVideoFrame,true,mode+' decodes a visible video frame');
    assert.equal(await page.evaluate(()=>attempt(adjacentVideo)),'NotAllowedError',mode+' still denies adjacent autoplay');
    assert.equal(await page.locator('#native').evaluate(media=>media.paused),true,mode+' blocks native attribute autoplay');
    await nativeButton('native');await isPlaying('native');
    if(mode==='enhanced')assert.equal(await page.locator('#passive').count(),0,'Enhanced still removes unattended media');
    console.log(`PASS: ${mode}, ${preparation}, XHS Image Dark Mode ${imageDark}, XHS Keyboard Navigation ${keyboard}.`);
  }
  const playerCases=[
    {imageDark:false,keyboard:false,preparations:['reload','direct-reload','replace']},
    {imageDark:true,keyboard:false,preparations:['reload']},
    {imageDark:false,keyboard:true,preparations:['replace']},
    {imageDark:true,keyboard:true,preparations:['reuse','reload','direct-reload','replace']}
  ];
  for(const settings of playerCases){
    await command({type:'UI_SET_XHS_IMAGE_DARK_MODE_ENABLED',enabled:settings.imageDark});
    await command({type:'UI_SET_ENABLED',featureId:'xhsNavigation',enabled:settings.keyboard});
    for(const mode of ['standard','enhanced']){
      await command({type:'UI_SET_BEHAVIOR_RULE',featureId:'noAutoplay',rule:'xiaohongshu.com',behavior:mode});
      for(const preparation of settings.preparations)await checkPlayer(mode,preparation,settings);
    }
  }
  const combinations=[['inactive','inactive'],['standard','inactive'],['enhanced','inactive'],['inactive','standard'],['standard','standard'],['enhanced','standard']];
  for(const [ns,na]of combinations){
    await setMode('nativeScroll',ns);await setMode('noAutoplay',na);
    await page.goto('https://media-controls.test/');
    for(const [key,mode]of [[nsKey,ns],[naKey,na]]){
      if(mode!=='inactive')await page.waitForFunction(({key,mode})=>window[Symbol.for(key)]?.active&&window[Symbol.for(key)].mode===mode,{key,mode});
    }
    await page.waitForFunction(()=>video.readyState>=2&&document.querySelector('#audio').readyState>=2);
    assert.equal(await page.evaluate(()=>window[Symbol.for('cosmic-gemini.no-autoplay.runtime')]?.active===true),na!=='inactive');
    await page.locator('#unrelated').click();
    const scriptPlay=await page.evaluate(async()=>{try{await video.play();return 'played';}catch(error){return error.name;}});
    assert.equal(scriptPlay,na==='inactive'?'played':'NotAllowedError');
    await page.locator('#video').evaluate(v=>v.pause());await isPaused('video');await expireIntent();
    await nativeButton('video');await isPlaying('video');
    await page.waitForFunction(()=>video.currentTime>0);
    if(na!=='inactive'){
      assert.equal(await page.evaluate(async()=>{try{await document.querySelector('#other').play();return 'played';}catch(error){return error.name;}}),'NotAllowedError','native control must not authorize another player');
      assert.equal(await page.evaluate(key=>window[Symbol.for(key)].hasRecentPlaybackIntent(),naKey),false);
    }
    await nativeButton('video');await isPaused('video');await expireIntent();
    await nativeButton('video');await isPlaying('video');
    await nativeButton('video');await isPaused('video');await expireIntent();
    await nativeButton('audio');await isPlaying('audio');
    await nativeButton('audio');await isPaused('audio');await expireIntent();
    await page.locator('#custom').click();await isPlaying('video');
    if(na!=='inactive')assert.equal(await page.evaluate(async()=>{try{await document.querySelector('#other').play();return 'played';}catch(error){return error.name;}}),'NotAllowedError','explicit play must not open a page-wide playback window');
    await page.locator('#video').evaluate(v=>v.pause());await isPaused('video');await expireIntent();
    await page.locator('#delayed').click();await isPlaying('video');
    assert.equal(await page.evaluate(()=>window.customError||null),null);
    console.log(`PASS: Native Scroll ${ns}; No Autoplay ${na}; native video/audio, replay, custom controls, and delayed start.`);
  }
  // Both products active: keyboard and full-screen controls use the same media.
  await page.locator('#video').evaluate(v=>v.pause());await isPaused('video');await expireIntent();
  await page.locator('#video').focus();await page.keyboard.press('Space');await isPlaying('video');
  await page.locator('#video').evaluate(v=>v.pause());await isPaused('video');await expireIntent();
  await page.locator('#fullscreen').click();await page.waitForFunction(()=>document.fullscreenElement===video);
  await nativeButton('video');await isPlaying('video');
  await page.evaluate(()=>document.exitFullscreen());
  await page.waitForFunction(()=>!document.fullscreenElement);
  // Attribute-driven playback remains blocked, even after a different native player was used.
  await page.evaluate(()=>{
    const auto=document.createElement('video');auto.id='automatic';auto.src='/clip.webm';auto.muted=true;auto.controls=true;auto.autoplay=true;
    auto.addEventListener('play',()=>{window.automaticPlayObserved=true;});document.body.append(auto);
  });
  await page.waitForFunction(()=>window.automaticPlayObserved===true&&document.querySelector('#automatic').paused);
  // Revoke automatic audio permission without interrupting deliberate audio/video.
  await command({type:'UI_SET_AUDIO_AUTOPLAY_ALL_SITES',enabled:true});
  await page.waitForFunction(key=>window[Symbol.for(key)]?.audioAllowed===true,naKey);
  await expireIntent();
  await page.evaluate(async()=>{
    window.automaticContext=new AudioContext();window.manualContext=new AudioContext();
    await Promise.all([automaticContext.resume(),manualContext.resume()]);
  });
  await page.locator('#listen').click();
  await page.evaluate(()=>manualContext.resume());
  await expireIntent();
  await command({type:'UI_SET_AUDIO_AUTOPLAY_ALL_SITES',enabled:false});
  await page.waitForFunction(()=>automaticContext.state==='suspended'&&manualContext.state==='running'&&!video.paused);
  await page.evaluate(()=>Promise.all([automaticContext.close(),manualContext.close()]));

  // Manual players keep their own video and Web Audio timelines through
  // buffering/restart and audio permission changes, without authorizing others.
  for (const modern of [false,true]) {
    await page.evaluate(async modern=>{
      window.graphMedia=video;
      if(modern){
        const replacement=video.cloneNode(true);replacement.id='modernVideo';
        document.querySelector('#player').append(replacement);window.graphMedia=replacement;
        await replacement.play();
      }
      const context=new AudioContext();window.linkedContext=context;
      const source=modern?new MediaElementAudioSourceNode(context,{mediaElement:graphMedia}):context.createMediaElementSource(graphMedia);
      source.connect(context.destination);
    },modern);
    await page.waitForFunction(()=>linkedContext.state==='running');
    await expireIntent();
    await page.evaluate(async()=>{graphMedia.pause();await linkedContext.suspend();await linkedContext.resume();await graphMedia.play();});
    await page.waitForFunction(()=>linkedContext.state==='running'&&!graphMedia.paused);
    const clock=await page.evaluate(()=>linkedContext.currentTime);
    await page.waitForFunction(before=>linkedContext.currentTime>before+.08,clock);
    await page.evaluate(()=>linkedContext.close());
  }
  await expireIntent();
  await page.evaluate(async()=>{
    const companion=document.createElement('audio');companion.id='companion';companion.src='/sound.wav';companion.loop=true;
    document.querySelector('#player').append(companion);await companion.play();companion.pause();await companion.play();
    video.currentTime=.25;
  });
  await isPlaying('companion');await isPlaying('video');
  assert.equal(await page.evaluate(async()=>{try{await document.querySelector('#other').play();return 'played';}catch(error){return error.name;}}),'NotAllowedError');
  await setMode('noAutoplay','enhanced');
  await page.waitForFunction(key=>window[Symbol.for(key)]?.mode==='enhanced',naKey);
  assert.equal(await page.locator('#video').count(),1,'Enhanced mode retains a manually started player');
  assert.equal(await page.locator('#companion').count(),1);
  await isPlaying('video');await isPlaying('companion');
  await page.evaluate(()=>{const v=document.createElement('video');v.src='/clip.webm';document.body.append(v);});
  await page.waitForFunction(()=>!Array.from(document.querySelectorAll('video')).some(video=>!video.id));
  await setMode('noAutoplay','inactive');await setMode('nativeScroll','inactive');
  await page.waitForFunction(({naKey,nsKey})=>!window[Symbol.for(naKey)]&&!window[Symbol.for(nsKey)],{naKey,nsKey});

  // Fresh documents ensure prior native/custom controls cannot mask surface recognition.
  for(const [mode,path]of [['standard','/surface'],['standard','/surface-lazy'],['enhanced','/surface-lazy']]){
    await setMode('noAutoplay',mode);
    await page.goto(`https://media-controls.test${path}`);
    await page.waitForFunction(({key,mode})=>window[Symbol.for(key)]?.active&&window[Symbol.for(key)].mode===mode,{key:naKey,mode});
    await page.locator('#cover').click();await isPlaying('video');
    await page.waitForFunction(()=>document.querySelector('#video').currentTime>0);
    assert.equal(await page.evaluate(()=>window.surfaceError||null),null);
    assert.equal(await page.evaluate(key=>window[Symbol.for(key)].hasRecentPlaybackIntent(),naKey),false);
    if(mode==='standard')assert.equal(await page.evaluate(async()=>{
      try{await document.querySelector('#other').play();return 'played';}catch(error){return error.name;}
    }),'NotAllowedError','an unlabelled cover does not authorize another player');
    await page.locator('#video').evaluate(async video=>{video.pause();video.src='/clip.webm?revision=2';video.load();await video.play();});
    await isPlaying('video');
    console.log(`PASS: No Autoplay ${mode}; unlabelled ${path.endsWith('lazy')?'lazy':'existing'} media surface and source reset.`);
  }
  await setMode('noAutoplay','inactive');
  await page.waitForFunction(key=>!window[Symbol.for(key)],naKey);

  for(const [mode,path] of [
    ['standard','/shadow-cover-closed'],['standard','/shadow-cover-hidden'],['enhanced','/shadow-cover-hidden'],
    ['standard','/shadow-cover-internal'],['standard','/shadow-cover-toolbar'],['standard','/shadow-cover-named']
  ]){
    await setMode('noAutoplay',mode);await page.goto('https://media-controls.test'+path);
    await page.waitForFunction(({key,mode})=>window[Symbol.for(key)]?.mode===mode,{key:naKey,mode});
    assert.equal(await page.evaluate(()=>attempt(otherVideo)),'NotAllowedError');
    if(path.endsWith('toolbar'))await page.locator('#toolbar').click();
    else if(path.endsWith('internal'))await page.locator('#target').click();
    else if(path.endsWith('hidden')&&mode==='standard'){
      await page.locator('#cover').focus();await page.keyboard.press('Enter');
    }else await page.locator('#cover').click();
    await page.waitForFunction(()=>window.result);
    assert.equal(await page.evaluate(()=>result),'played',mode+' '+path);
    await page.waitForFunction(()=>!video.paused&&video.currentTime>0);
    assert.equal(await page.evaluate(()=>attempt(otherVideo)),'NotAllowedError');
    await page.evaluate(async()=>{video.pause();await video.play();});
    console.log('PASS: No Autoplay '+mode+'; '+path.slice(1)+' starts only its own video and supports replay.');
  }
  await page.goto('https://media-controls.test/shadow-cover-ambiguous');
  await page.waitForFunction(key=>window[Symbol.for(key)]?.mode==='standard',naKey);
  await page.locator('#cover').click();
  await page.waitForFunction(()=>window.result);
  assert.equal(await page.evaluate(()=>result),'NotAllowedError','an ambiguous shadow tree grants no playback permission');

  for(const mode of ['standard','enhanced']){
    await setMode('noAutoplay',mode);await page.goto('https://media-controls.test/pronunciation');
    await page.waitForFunction(key=>window[Symbol.for(key)]?.active,naKey);
    assert.equal(await page.evaluate(()=>attempt(speech)),'NotAllowedError');
    await page.locator('#listen').click();
    assert.equal(await page.evaluate(()=>manualResult),'played');
    assert.equal(await page.evaluate(()=>otherResult),'NotAllowedError');
    await page.waitForFunction(()=>!speech.paused&&speech.currentTime>0);
    assert.equal(await page.evaluate(()=>speech.isConnected),false);
    await page.evaluate(()=>speech.pause());
    await page.locator('#listen').focus();await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>manualResult),'played');
    await page.waitForFunction(()=>!speech.paused&&speech.currentTime>0);
    await page.evaluate(()=>speech.pause());
    await page.locator('#hear').click();
    await page.waitForFunction(()=>window.lateSpeech&&!lateSpeech.paused&&lateSpeech.currentTime>0);
    assert.equal(await page.evaluate(()=>manualResult),'played');
    assert.equal(await page.evaluate(()=>attempt(unrelated)),'NotAllowedError');
    for(const control of ['ordinary','missing']){
      await page.locator('#'+control).click();
      assert.equal(await page.evaluate(()=>otherResult),'NotAllowedError');
    }
    console.log('PASS: No Autoplay '+mode+'; detached pronunciation audio, keyboard/replay, delayed creation, and unrelated autoplay denial.');
  }

  for(const [mode,path]of [['standard','/intent-aria'],['standard','/intent-lazy'],['standard','/intent-audio'],['enhanced','/intent-audio'],['standard','/intent-shadow'],['standard','/intent-audio-local']]){
    await setMode('noAutoplay',mode);await page.goto(`https://media-controls.test${path}`);
    await page.waitForFunction(key=>window[Symbol.for(key)]?.active,naKey);
    await page.locator('#trigger').focus();await page.keyboard.press('Enter');
    await page.waitForFunction(()=>window.targetMedia&&!targetMedia.paused&&targetMedia.currentTime>0);
    assert.equal(await page.evaluate(()=>window.intentError||null),null);
    if(mode==='standard')assert.equal(await page.evaluate(async()=>{try{await document.querySelector('#other').play();return 'played';}catch(error){return error.name;}}),'NotAllowedError');
    console.log(`PASS: No Autoplay ${mode}; ${path.slice(8)} control, keyboard start, and unrelated-player denial.`);
  }
  await setMode('noAutoplay','standard');await page.goto('https://media-controls.test/intent-frame');
  const embedded=page.frames().find(frame=>frame.parentFrame());
  assert.ok(embedded,'embedded player frame exists');
  await embedded.waitForURL('https://media-controls.test/surface-lazy');
  await embedded.waitForFunction(key=>window[Symbol.for(key)]?.active,naKey,{polling:100});
  await page.frameLocator('iframe').locator('#cover').click();
  await embedded.waitForFunction(()=>!document.querySelector('#video').paused&&document.querySelector('#video').currentTime>0);
  console.log('PASS: Embedded player follows top-page No Autoplay policy and accepts a manual cover click.');
  await setMode('noAutoplay','inactive');

  // Related managed-media paths must also leave deliberate playback intact.
  await context.route('https://news.qq.com/**',route=>new URL(route.request().url()).pathname==='/clip.webm'
    ?route.fulfill({contentType:'video/webm',body:videoBytes})
    :route.fulfill({contentType:'text/html',body:'<!doctype html><title>Managed media fixture</title><div class="qnt-p" id="article-player"><div class="videoPlayer" id="surface"><button id="play-button">Play</button><video id="managed" src="/clip.webm" controls loop width="480" height="270"></video></div></div><script>document.querySelector("#play-button").onclick=()=>document.querySelector("#managed").play()</script>'}));
  const managed=await context.newPage();managed.on('pageerror',error=>errors.push(error.message));
  await managed.goto('https://news.qq.com/fixture');
  await managed.addScriptTag({content:await readFile(resolve('extension/content/ad-marshal/ad-marshal-runtime.js'),'utf8')});
  await managed.evaluate(()=>{
    const runtime=window[Symbol.for('cosmic-gemini.ad-marshal.runtime')];
    runtime.onConfigure({detail:JSON.stringify({token:runtime.token,config:{active:true,siteId:'newsQqCom'}})});
  });
  await managed.locator('#play-button').click();
  await managed.waitForFunction(()=>!document.querySelector('#managed').paused);
  assert.equal(await managed.locator('#managed').evaluate(video=>video.muted),false);
  const before=await managed.locator('#managed').evaluate(video=>({source:video.currentSrc,time:video.currentTime}));
  await managed.evaluate(()=>{
    document.querySelector('#surface').className='videoPlayerMini';
    const rail=document.createElement('div');rail.id='content-right';rail.className='content-right';
    const wrapper=document.createElement('div');wrapper.className='video-wrap';
    wrapper.append(document.querySelector('#article-player'));rail.append(wrapper);document.body.append(rail);
  });
  await managed.waitForFunction(time=>document.querySelector('#managed')?.currentTime>time+.08,before.time);
  assert.equal(await managed.locator('#managed').isVisible(),true);
  assert.equal(await managed.locator('#managed').evaluate(video=>video.currentSrc),before.source);
  assert.equal(await managed.locator('#managed').evaluate(video=>video.paused),false);
  await managed.evaluate(()=>{
    const runtime=window[Symbol.for('cosmic-gemini.ad-marshal.runtime')];runtime.onDispose({detail:runtime.token});
  });
  await managed.close();
  assert.deepEqual(errors,[]);
  const readmePath=join(artifacts,'README.md');
  const previousReadme=await readFile(readmePath,'utf8').catch(()=> '');
  const notesStart=previousReadme.indexOf('\n## ');
  const retainedNotes=notesStart<0?'':previousReadme.slice(notesStart);
  await writeFile(readmePath,`# No Autoplay fixtures\n\nRun scripts/browser/test-no-autoplay-browser.mjs with PDF_VIEWER_PLAYWRIGHT and PDF_VIEWER_CHROME pointing to the local test runtime. It uses a disposable profile and serves all media in memory. native.webm is a reusable tiny synthetic VP8 clip, generated only if missing; the silent WAV is generated in RAM. No browsing/account content or logs are saved.\n\nCoverage: Native Scroll off/Standard/Enhanced with No Autoplay off/Standard, native video/audio controls, pause/replay, explicit and delayed custom controls, unlabelled covers over existing/lazy media, surface source resets, Enhanced lazy-player activation, external/late ARIA targets, hidden audio, detached pronunciation audio via mouse/keyboard and delayed creation, open and closed Shadow DOM, slotted and internal covers, nested and ambiguous players, child frames, immediate unrelated-player denial, unrelated click rejection, per-player permissions, keyboard, full screen, native attribute autoplay, Enhanced removal, and lifecycle cleanup. Playback coverage also includes linked Web Audio clock progression through factory and constructor associations, companion audio, source/quality changes, manual Enhanced-mode exemptions, and managed-player floating/reparenting without hiding or reloading. Unit tests cover surface geometry, keyboard activation, navigation/ambiguity rejection, zero click-time subtree scans, one-context audio selection, missing-target and autoplay-option rejection, gesture expiry, document-lifetime authorization, audio permission changes, weak ownership beyond the strong map limit, Web Audio interruptions/rejections/aliases, reinjection, and wrapper ownership.\n`+retainedNotes);
  console.log('PASS: Keyboard/fullscreen; manual video/Web Audio clocks; pause/replay and companion audio; independent autoplay denial; Enhanced manual-player exemption; cleanup and no page errors.');
} finally {await context.close();await rm(folder,{recursive:true,force:true});}
