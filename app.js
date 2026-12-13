'use strict';

const modes = globalThis.WUWA_MODES;
const catalog = globalThis.WUWA_CATALOG.characters;
const byId = new Map(catalog.map(character => [character.id, character]));
const copy = {
  ru:{
    subtitle:'Собери подборку любимых персонажей.', modeLabel:'Раздел коллажа', categoryLabel:'Категории',
    download:'Скачать PNG', picker:'Выбери персонажа', search:'Поиск по имени',
    empty:'Никого не найдено.', clear:'Очистить панель',
    legal:'Неофициальный фан-проект. Персонажи и арты © Kuro Games.',
    loading:'Загружаем арты…', failed:'Не загрузился арт', error:'Ошибка создания PNG.',

    selected:(n,total)=>'Выбрано ' + n + ' из ' + total, detail:(name,n)=>name + ' · ' + n + ' в каталоге',
    crop:'Настроить кадр', cropX:'Влево / вправо', cropY:'Вверх / вниз', cropZoom:'Масштаб', cropReset:'Вернуть автокадр',
    outfit:'Костюм', original:'Оригинал', appearance:'Внешность', male:'Мужская', female:'Женская',
    preview:'Предпросмотр коллажа', blank:'СВОБОДНО', showNames:'Показывать имена персонажей'
  },
  en:{
    subtitle:'Build a collage of your favorite characters.', modeLabel:'Collage mode', categoryLabel:'Categories',
    download:'Download PNG', picker:'Choose a character', search:'Search by name',
    empty:'No characters found.', clear:'Clear panel',
    legal:'Unofficial fan project. Characters and artwork © Kuro Games.',
    loading:'Loading artwork…', failed:'Artwork unavailable', error:'Could not create the PNG.',

    selected:(n,total)=>n + ' of ' + total + ' selected', detail:(name,n)=>name + ' · ' + n + ' in the catalog',
    crop:'Adjust framing', cropX:'Left / right', cropY:'Up / down', cropZoom:'Zoom', cropReset:'Reset to auto',
    outfit:'Outfit', original:'Original', appearance:'Appearance', male:'Male', female:'Female',
    preview:'Collage preview', blank:'EMPTY', showNames:'Show character names'
  }
};
const $ = id => document.getElementById(id);
const canvas = $('poster');
const ctx = canvas.getContext('2d');
const cardFontSample = [
  ...catalog.flatMap(character=>[character.ru,character.en]),
  ...Object.values(modes).flatMap(mode=>mode.panels.flatMap(panel=>[panel[1],panel[2]])),
  ...Object.values(copy).flatMap(language=>[language.blank,language.failed])
].filter(Boolean).join(' · ');
let cardFont = 'system-ui';
const cardFontReady = document.fonts.load('600 24px Geologica',cardFontSample).then(fonts=>{
  if (fonts.length && fonts.every(font=>font.status==='loaded')) cardFont='Geologica, system-ui';
}).catch(()=>{});
const layout = {margin:21,gap:12,top:21,footer:49,radius:31};
const key = 'wuwa-favorites-v1';
let saved;
try { saved = JSON.parse(localStorage.getItem(key)); } catch {}
let languagePreference = ['ru','en'].includes(saved?.lang) ? saved.lang : undefined;
let lang = languagePreference ?? (/^ru(?:-|$)/i.test(navigator.language) ? 'ru' : 'en');
let showNames = saved?.showNames === true;
const savedMode = saved?.mode;
let mode = Object.hasOwn(modes,savedMode) ? savedMode : 'elements';
const savedActive = saved?.activeByMode ?? {elements:saved?.active};
const mergedRegions = ['region-ashinohara','region-fractsidus','region-night-city'];
const savedSelection = {...saved?.selection};
if (!Object.hasOwn(savedSelection,'region-other')) {
  const previous = [savedActive.regions,...mergedRegions].find(id=>
    mergedRegions.includes(id) && belongs(byId.get(savedSelection[id]),'regions','region-other')
  );
  if (previous) savedSelection['region-other'] = savedSelection[previous];
}
const activeByMode = Object.fromEntries(Object.entries(modes).map(([id,{panels}])=>[
  id, id === 'regions' && mergedRegions.includes(savedActive[id]) ? 'region-other' :
    panels.some(([panel])=>panel===savedActive[id]) ? savedActive[id] : panels[0][0]
]));
let active = activeByMode[mode];
const selection = Object.fromEntries(Object.entries(modes).flatMap(([type,{panels}])=>panels.map(([id,,,,starter])=>{
  const selected = Object.hasOwn(savedSelection,id) ? savedSelection[id] : starter;
  const candidate = type === 'weapons' && byId.get(selected)?.roverAppearance ? 'rover' : selected;
  return [id,candidate === null || belongs(byId.get(candidate),type,id) ? candidate : starter];
})));
const adjustments = saved?.adjustments && typeof saved.adjustments === 'object' && !Array.isArray(saved.adjustments)
  ? saved.adjustments : {};
const outfitSelections = saved?.outfitSelections && typeof saved.outfitSelections === 'object' && !Array.isArray(saved.outfitSelections)
  ? saved.outfitSelections : {};
for (const settings of [adjustments,outfitSelections]) {
  for (const [setting,value] of Object.entries(settings)) {
    const separator = setting.indexOf(':');
    if (!mergedRegions.includes(setting.slice(0,separator))) continue;
    const migrated = 'region-other' + setting.slice(separator);
    if (!Object.hasOwn(settings,migrated)) settings[migrated] = value;
    delete settings[setting];
  }
}
const appearanceSelections = {
  'weapon-2':byId.get(saved?.selection?.['weapon-2'])?.roverAppearance,
  ...saved?.appearanceSelections
};
for (const legacyId of ['1501','1502']) {
  const legacyKey = 'weapon-2:' + legacyId;
  const appearance = byId.get(legacyId).roverAppearance;
  const newKey = 'weapon-2:rover:' + appearance;
  if (adjustments[legacyKey] && !adjustments[newKey]) adjustments[newKey] = adjustments[legacyKey];
}
const cropInputs = ['crop-x','crop-y','crop-zoom'].map($);
const autoFrame = [0,0,100];

const cropCache = new WeakMap();
// Face center and width as fractions of the uncropped portrait.
const portraitFraming = {
  1102:[.51,.33,.17], 1103:[.48,.35,.16], 1104:[.62,.31,.16],
  1105:[.49,.34,.17], 1106:[.55,.175,.135], 1107:[.52,.33,.15],
  1108:[.55,.32,.16], 1109:[.51,.36,.17], 1110:[.68,.105,.15],
  1202:[.53,.32,.16], 1203:[.51,.40,.17], 1204:[.52,.32,.16],
  1205:[.46,.33,.15], 1206:[.51,.32,.16], 1207:[.52,.38,.16],
  1208:[.55,.31,.16], 1209:[.50,.34,.16], 1210:[.47,.31,.14],
  1211:[.54,.35,.15], 1212:[.52,.37,.15], 1301:[.39,.31,.16],
  1302:[.51,.34,.14], 1303:[.53,.31,.16], 1304:[.48,.34,.15],
  1305:[.50,.31,.17], 1306:[.54,.35,.17], 1307:[.47,.34,.16],
  1308:[.58,.33,.17], 1309:[.50,.34,.16], 1310:[.46,.34,.16],
  1311:[.53,.31,.16], 1312:[.54,.35,.16], 1402:[.50,.36,.16],
  1403:[.55,.30,.16], 1404:[.35,.30,.15], 1405:[.50,.37,.16],
  1406:[.50,.34,.16], 1407:[.54,.38,.16], 1408:[.46,.34,.16],
  1409:[.52,.36,.15], 1410:[.54,.34,.16], 1411:[.52,.33,.16],
  1412:[.51,.33,.16], 1413:[.55,.38,.16], 1501:[.50,.34,.16],
  1502:[.46,.34,.16], 1503:[.51,.41,.16], 1504:[.48,.35,.16],
  1505:[.685,.175,.145], 1506:[.52,.38,.16], 1507:[.55,.33,.15],
  1508:[.57,.36,.15], 1509:[.42,.34,.14], 1510:[.54,.35,.16],
  1511:[.52,.34,.16], 1512:[.50,.34,.16], 1601:[.51,.34,.16],
  1602:[.41,.36,.16], 1603:[.53,.34,.15], 1604:[.46,.34,.16],
  1605:[.50,.34,.16], 1606:[.48,.43,.16], 1607:[.52,.36,.16],
  1608:[.54,.37,.16], 1610:[.55,.166,.14]
};
const outfitFraming = {
  '1102:exorcistic-adjuration':[.46,.33,.075],
  '1107:splashing-summer':[.48,.39,.066],
  '1108:lune-noire':[.50,.38,.060],
  '1205:laurel-nymph':[.40,.53,.065],
  '1209:plush-dream':[.52,.44,.070],
  '1304:peach-blossom':[.53,.29,.085],
  '1507:downtown-repose':[.50,.28,.073],
  '1508:peach-parfait':[.48,.35,.070],
  '1509:peppermint':[.48,.39,.075],
  'male:perpetual-spark':[.48,.24,.082],
  'female:perpetual-spark':[.53,.23,.082]
};
const imageCache = new Map();
let paintVersion = 0;
let ready = false;
let exporting = false;
let actionMessage = '';
let missing = [];

const t = () => copy[lang];
const panels = () => modes[mode].panels;
const panelName = id => panels().find(panel=>panel[0]===id)[lang==='ru'?1:2];
function belongs(character,type,id) {
  return character?.[type] === id;
}
function characterName(character,language = lang) {
  return character?.[language] ?? '';
}
const matchName = value => value.toLocaleLowerCase().normalize('NFKC').replaceAll('ё','е');

function persist() {
  try {
    localStorage.setItem(key,JSON.stringify({lang:languagePreference,mode,active,activeByMode,selection,adjustments,outfitSelections,appearanceSelections,showNames}));
  } catch {}
}
function selectedAppearance(panel) {
  const appearances = byId.get(selection[panel])?.appearances;
  return appearances?.find(appearance=>appearance.id===appearanceSelections[panel]) ?? appearances?.[0];
}
function characterKey(panel) {
  const appearance = selectedAppearance(panel);
  return panel + ':' + selection[panel] + (appearance ? ':' + appearance.id : '');
}
function outfitsFor(panel) {
  return selectedAppearance(panel)?.outfits ?? byId.get(selection[panel])?.outfits ?? [];
}
function selectedOutfit(panel) {
  return outfitsFor(panel).find(outfit=>outfit.id===outfitSelections[characterKey(panel)]);
}
function cropKey(id) {
  const outfit = selectedOutfit(id);
  return characterKey(id) + (outfit ? ':' + outfit.id : '');
}
function adjustment(element) {
  const values = adjustments[cropKey(element)];
  if (!Array.isArray(values) || values.length !== cropInputs.length) return autoFrame;
  return values.map((value,index) => {
    const {min,max} = cropInputs[index];
    return Number.isFinite(value) ? Math.min(Number(max),Math.max(Number(min),value)) : autoFrame[index];
  });
}
function renderCropControls() {
  const character = byId.get(selection[active]);
  $('crop-title').textContent = t().crop + ' · ' + (character ? characterName(character) : panelName(active));
  $('crop-fields').disabled = !character;
  const appearances = character?.appearances ?? [];
  $('appearance-control').hidden = !appearances.length;
  $('appearance').replaceChildren(...appearances.map(appearance=>new Option(t()[appearance.id],appearance.id)));
  $('appearance').value = selectedAppearance(active)?.id ?? '';
  const outfits = outfitsFor(active);
  $('outfit-control').hidden = !outfits.length;
  $('outfit').replaceChildren(new Option(t().original,''),...outfits.map(outfit=>new Option(outfit[lang],outfit.id)));
  $('outfit').value = selectedOutfit(active)?.id ?? '';
  const values = adjustment(active);
  cropInputs.forEach((input,index)=>{input.value=values[index]});
  $('crop-reset').disabled = values.every((value,index)=>value===autoFrame[index]);
}
function imageFrom(src) {
  if (!imageCache.has(src)) {
    const promise = new Promise((resolve,reject) => {
      const img = new Image();
      const timer = setTimeout(()=>finish(new Error('Timeout')),8000);
      function finish(error) {
        clearTimeout(timer);
        img.onload = img.onerror = null;
        if (error) reject(error); else resolve(img);
      }
      img.onload = ()=>finish();
      img.onerror = ()=>finish(new Error('Image unavailable'));
      img.src = src;
    });
    imageCache.set(src,promise);
    promise.catch(()=>imageCache.delete(src));
  }
  return imageCache.get(src);
}
async function resolveArt(character, appearance, outfit) {
  try {
    const image = await imageFrom(outfit?.art ?? appearance?.art ?? character.art);
    const owner = appearance?.id ?? character.roverAppearance ?? character.id;
    const frame = outfit ? outfitFraming[owner+':'+outfit.id] : portraitFraming[appearance?.frameId ?? character.id];
    return {image,face:frame ?? inferCrop(image)};
  } catch {
    return null;
  }
}
// Locate compact, warm-colored regions within the opaque part of the artwork.
function faceCandidate(data,w,h,top,bottom,bodyX) {
  const size = bottom-top;
  const first = Math.max(0,Math.floor(top-size*.08));
  const last = Math.min(h-1,Math.ceil(top+size*.66));
  const mask = new Uint8Array(w*h);
  const stack = [];
  for (let y=first;y<=last;y++) for (let x=1;x<w-1;x++) {
    const i = y*w+x;
    const [r,g,b,a] = data.subarray(i*4,i*4+4);
    if (a>220 && r>132 && g>80 && r-g>=9 && r-g<95 && g-b>=2 && g-b<80 &&
        r-b>21 && r-b<125 && g/r>.61) mask[i]=1;
  }
  let best, score=0, runnerUp=0;
  for (let y=first;y<=last;y++) for (let x=1;x<w-1;x++) {
    const start = y*w+x;
    if (!mask[start]) continue;
    mask[start]=0;
    stack.push(start);
    let count=0,minX=x,maxX=x,minY=y,maxY=y;
    while (stack.length) {
      const current = stack.pop();
      const px = current%w, py = Math.floor(current/w);
      count++;
      minX=Math.min(minX,px); maxX=Math.max(maxX,px);
      minY=Math.min(minY,py); maxY=Math.max(maxY,py);
      for (const neighbor of [current-1,current+1,current-w,current+w]) {
        if (!mask[neighbor]) continue;
        mask[neighbor]=0;
        stack.push(neighbor);
      }
    }
    const width=maxX-minX+1, height=maxY-minY+1;
    const centerX=(minX+maxX+1)/2, centerY=(minY+maxY+1)/2;
    const coverage=count/(width*height);
    if (width<size*.042 || width>size*.35 || height<size*.045 || height>size*.30 ||
        width/height<.57 || width/height>2.05 || coverage<.32 || centerY>top+size*.59) continue;
    const rank = Math.exp(-(((centerY-top-size*.26)/(size*.27))**2)) *
      Math.exp(-(((centerX-bodyX)/(size*.43))**2)) *
      Math.exp(-(Math.log(height/(size*.12))**2)) * coverage;
    if (rank>score) {
      runnerUp=score;
      score=rank;
      best=[centerX/w, (centerY-height*.16)/h, width];
    } else runnerUp=Math.max(runnerUp,rank);
  }
  return score>.22 && score>runnerUp*1.12 ? best : null;
}
function inferCrop(img) {
  if (cropCache.has(img)) return cropCache.get(img);
  const input = document.createElement('canvas');
  const scale = 256 / Math.max(img.naturalWidth,img.naturalHeight);
  input.width = Math.max(1,Math.round(img.naturalWidth * scale));
  input.height = Math.max(1,Math.round(img.naturalHeight * scale));
  const mask = input.getContext('2d',{willReadFrequently:true});
  mask.drawImage(img,0,0,input.width,input.height);
  const {width:w,height:h} = input;
  const {data} = mask.getImageData(0,0,w,h);
  const rows = new Array(h).fill(0);
  for (let y=0;y<h;y++) for (let x=0;x<w;x++) {
    if (data[(y*w+x)*4+3]>185) rows[y]++;
  }
  const peak = Math.max(1,...rows);
  const top = Math.max(0,rows.findIndex(count=>count>peak*.21));
  const bottom = Math.max(top+1,rows.findLastIndex(count=>count>peak*.12));
  const band = Math.max(3,Math.floor((bottom-top)*.09));
  const focusY = Math.min(h-1,Math.round(top+(bottom-top)*.27));
  let total=0, weighted=0;
  for (let y=Math.max(top,focusY-band);y<=Math.min(h-1,focusY+band);y++) {
    for (let x=0;x<w;x++) {
      const alpha = data[(y*w+x)*4+3]/255;
      const weight = alpha**2 * Math.exp(-((x/w-.5)**2)/.045);
      total += weight;
      weighted += (x+.5) * weight;
    }
  }
  const bodyX = total ? weighted/total : w*.5;
  const face = faceCandidate(data,w,h,top,bottom,bodyX);
  const crop = face
    ? [face[0],face[1],face[2]/w]
    : [bodyX/w,(focusY+.5)/h,(bottom-top)*.12/w];
  cropCache.set(img,crop);
  return crop;
}
function panelBounds(index) {
  const rows = modes[mode].rows;
  const row = rows.findIndex((count,i)=>index < rows.slice(0,i+1).reduce((a,b)=>a+b,0));
  const column = index - rows.slice(0,row).reduce((a,b)=>a+b,0);
  const step = (canvas.width - 2*layout.margin + layout.gap)/rows[row];
  const height = (canvas.height - layout.top - layout.footer - layout.gap*(rows.length-1))/rows.length;
  const x = Math.round(layout.margin + column*step);
  return {
    x, y:layout.top + row*(height + layout.gap),
    width:Math.round(layout.margin + (column+1)*step)-layout.gap-x, height
  };
}

function drawPanelStars(index, {x,y,width,height}, color) {
  let seed = index + 47;
  const next = () => {
    seed = (Math.imul(seed,1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  ctx.save();
  ctx.fillStyle = color;
  for (let i=0;i<28;i++) {
    const starX = x + 12 + next() * (width-24);
    const depth = next() ** 1.65;
    const starY = y + 13 + depth * (height-26);
    const radius = 1 + next() * 1.5;
    ctx.globalAlpha = (.58 + next() * .33) * (1-depth*.43);
    ctx.beginPath();
    if (i%8===0) {
      const arm = radius*2.35;
      ctx.moveTo(starX,starY-arm);
      ctx.quadraticCurveTo(starX,starY,starX+arm,starY);
      ctx.quadraticCurveTo(starX,starY,starX,starY+arm);
      ctx.quadraticCurveTo(starX,starY,starX-arm,starY);
      ctx.quadraticCurveTo(starX,starY,starX,starY-arm);
    } else {
      ctx.arc(starX,starY,radius,0,Math.PI*2);
    }
    ctx.fill();
  }
  ctx.restore();
}
function drawPanel(index, art, icon) {
  const [id,,,color] = panels()[index];
  const panel = panelBounds(index);
  const {x,y,width,height} = panel;
  const compact = modes[mode].rows.length > 1;
  const region = mode === 'regions';
  const weapon = mode === 'weapons';
  const centerX = x+width/2;
  ctx.save();
  ctx.beginPath();
  ctx.roundRect(x,y,width,height,compact ? 20 : layout.radius);
  ctx.clip();
  ctx.fillStyle = '#18191b';
  ctx.fillRect(x,y,width,height);
  const background = ctx.createLinearGradient(0,y,0,y+height);
  background.addColorStop(0,'#141517');
  background.addColorStop(.36,'#292a2d');
  background.addColorStop(1,'#17181a');
  ctx.fillStyle = background;
  ctx.fillRect(x,y,width,height);
  drawPanelStars(index,panel,color);

  const character = byId.get(selection[id]);
  if (art) {
    const {image,face} = art;
    const [panX,panY,zoomPercent] = adjustment(id);
    const [anchorX,anchorY,faceWidth] = face ?? inferCrop(image);
    const faceScale = width*(compact ? .28 : weapon ? .40 : .46)/(image.naturalWidth*Math.max(.09,faceWidth));
    const scale = Math.min(height*2.35/image.naturalHeight,faceScale)*zoomPercent/100;
    const panScale = compact ? .65 : 1;
    ctx.imageSmoothingQuality='high';
    ctx.shadowColor='#080f2266';
    ctx.shadowBlur=18;
    ctx.drawImage(image,
      x+width*.5+panX*panScale-image.naturalWidth*scale*anchorX,
      y+height*.48+panY*panScale-image.naturalHeight*scale*anchorY,
      image.naturalWidth*scale,image.naturalHeight*scale);
    ctx.shadowBlur=0;
  }
  const fadeStart = y+height*.78;
  const shade = ctx.createLinearGradient(0,fadeStart,0,y+height);
  shade.addColorStop(0,'#0e0e1000');
  shade.addColorStop(1,art && !showNames ? '#0e0e103d' : '#0e0e10cc');
  ctx.fillStyle = shade;
  ctx.fillRect(x,fadeStart,width,y+height-fadeStart);

  const badgeY = region ? 225 : weapon ? 126 : y+height*(compact ? .14 : .178);
  const radius = region ? Math.min(70,width*.29) : weapon ? 54 : Math.min(60,width*.28);
  if (icon) {
    ctx.save();
    if (weapon) {
      ctx.shadowColor = '#080711ee';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 3;
    } else {
      ctx.beginPath();
      ctx.arc(centerX,badgeY,radius+(region ? 13 : 8),0,Math.PI*2);
      ctx.fillStyle = '#1c1d20ed';
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
      if (region) {
        ctx.beginPath();
        ctx.arc(centerX,badgeY,radius+3,0,Math.PI*2);
        ctx.clip();
      }
    }
    const scale = 2*radius/Math.max(icon.naturalWidth,icon.naturalHeight);
    const w=icon.naturalWidth*scale, h=icon.naturalHeight*scale;
    ctx.drawImage(icon,centerX-w/2,badgeY-h/2,w,h);
    ctx.restore();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (region || weapon) {
    ctx.font = '600 '+(compact ? 19 : 22)+'px '+cardFont;
    const label = panelName(id);
    const labelWidth = Math.min(width-20,ctx.measureText(label).width+24);
    const labelY = region ? badgeY+101 : badgeY+(icon ? radius+36 : 0);
    ctx.fillStyle = '#17181bec';
    if (region) {
      ctx.fillRect(x+5,labelY-16,width-10,32);
    } else {
      ctx.beginPath();
      ctx.roundRect(centerX-labelWidth/2,labelY-17,labelWidth,34,11);
      ctx.fill();
    }
    ctx.fillStyle = region ? '#f0f8f6' : '#edf6ff';
    ctx.fillText(label,centerX,labelY,labelWidth-14);
  }

  ctx.fillStyle = region ? '#f0f8f6' : '#edf6ff';

  if (!art || showNames) {
    ctx.font = '600 '+(compact ? 20 : 24)+'px '+cardFont;
    const name = characterName(character);
    const caption = art ? name : character ? (showNames ? name+' · ' : '')+t().failed : t().blank;
    ctx.fillText(caption,centerX,y+height-(compact ? 24 : 36),width-24);
  }
  ctx.restore();
}
function updateStatus() {
  $('download').disabled = !ready || exporting;
  $('status').textContent = actionMessage ? t()[actionMessage] : !ready ? t().loading :
    missing.length ? t().failed + ' · ' + missing.map(character=>characterName(character)).join(', ') : '';
  $('progress').textContent = t().selected(panels().filter(([id])=>selection[id]).length,panels().length);
}
async function paint() {
  const epoch = ++paintVersion;
  ready = false;
  updateStatus();
  await cardFontReady;
  await Promise.all(panels().map(async panel => {
    const [id] = panel;
    const character = byId.get(selection[id]);
    const [art,icon] = await Promise.all([
      character ? resolveArt(character,selectedAppearance(id),selectedOutfit(id)) : null, loadBadge(panel)
    ]);
    return {art,icon,character};
  })).then(results => {
    if (epoch !== paintVersion) return;
    const visibleOutfits = new Set(panels().map(([id])=>selectedOutfit(id)?.art));
    for (const src of imageCache.keys()) {
      if (src.startsWith('assets/outfits/') && !visibleOutfits.has(src)) imageCache.delete(src);
    }
    ctx.fillStyle = '#0d0e10';
    ctx.fillRect(0,0,canvas.width,canvas.height);
    results.forEach(({art,icon},index)=>drawPanel(index,art,icon));
    ctx.save();
    const site = 'https://myakku.github.io/wuwa-favorites/';
    ctx.font = '600 23px system-ui';
    ctx.fillStyle = '#dededb';
    ctx.textAlign = 'right';
    ctx.fillText(site,canvas.width-layout.margin,canvas.height-16);
    ctx.restore();
    missing = results.flatMap(({character,art})=>character && !art ? [character] : []);
    ready = true;
    updateStatus();
  });
}

function setActive(id, focus) {
  active = id;
  activeByMode[mode] = id;
  $('search').value = '';
  persist();
  renderPicker();
  if (focus) $('elements').querySelector('[aria-pressed=true]').focus({preventScroll:true});
}
function panelButton([id,,,color,,icon],preview) {
  const button = document.createElement('button');
  button.type = 'button';
  button.style.setProperty('--accent',color);
  button.setAttribute('aria-pressed',String(id===active));
  if (preview) {
    button.setAttribute('aria-label',panelName(id));
    button.onclick = ()=>{
      setActive(id,true);
      $('picker').scrollIntoView({block:'nearest'});
    };
  } else {
    const marker = document.createElement(icon ? 'img' : 'span');
    if (icon) {
      marker.src = icon;
      marker.alt = '';
      marker.className = 'category-icon';
    } else {
      marker.className = 'dot';
      marker.setAttribute('aria-hidden','true');
    }
    button.append(marker,panelName(id));
    button.onclick = ()=>setActive(id,true);
  }
  return button;
}
function renderPicker() {
  renderCropControls();
  $('elements').replaceChildren(...panels().map(panel=>panelButton(panel,false)));
  $('preview-controls').replaceChildren(...panels().map((panel,index)=>{
    const button=panelButton(panel,true);
    const {x,y,width,height}=panelBounds(index);
    button.style.left=100*x/canvas.width+'%';
    button.style.width=100*width/canvas.width+'%';
    button.style.top=100*y/canvas.height+'%';
    button.style.height=100*height/canvas.height+'%';
    return button;
  }));
  const available = catalog.filter(character=>belongs(character,mode,active));
  $('picker-detail').textContent = t().detail(panelName(active),available.length);
  $('clear').disabled = !selection[active];
  const query = matchName($('search').value.trim());
  const filtered = available.filter(character=>[characterName(character,'ru'),characterName(character,'en'),...character.aliases].some(name=>matchName(name).includes(query)));
  filtered.sort((a,b)=>characterName(a).localeCompare(characterName(b),lang));
  const color = panels().find(([id])=>id===active)[3];
  $('choices').replaceChildren(...filtered.map(character=>{
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'choice';
    button.dataset.id = character.id;
    button.setAttribute('aria-pressed',String(selection[active]===character.id));
    const portrait = document.createElement('span');
    portrait.className = 'portrait';
    portrait.style.setProperty('--accent',color+'55');
    portrait.setAttribute('aria-hidden','true');
    const initial = document.createElement('span');
    initial.textContent = characterName(character).charAt(0);
    const img = new Image();
    img.alt = '';
    img.loading = 'lazy';
    img.decoding = 'async';
    let index = 0;
    img.onload = ()=>{initial.hidden=true;img.hidden=false};
    img.onerror = ()=>{if (index<character.icons.length) img.src=character.icons[index++];else img.hidden=true};
    portrait.append(initial,img);
    img.hidden = false;
    if (character.icons.length) img.src=character.icons[index++];
    else img.hidden=true;
    button.append(portrait,characterName(character));
    button.onclick = ()=>{
      selection[active]=character.id;
      actionMessage='';
      persist();
      renderPicker();
      $('choices').querySelector('[data-id="'+character.id+'"]')?.focus({preventScroll:true});
      paint();
    };
    return button;
  }));
  if (!filtered.length) $('choices').textContent = t().empty;
}
function localize() {
  document.documentElement.lang = lang;
  $('poster-size').textContent = 'PNG / ' + canvas.width + ' × ' + canvas.height;
  for (const [id,label] of Object.entries({
    subtitle:'subtitle','download-label':'download','picker-title':'picker','search-label':'search',
    clear:'clear',legal:'legal',
    'crop-x-label':'cropX','crop-y-label':'cropY','crop-zoom-label':'cropZoom','crop-reset':'cropReset',
    'outfit-label':'outfit','appearance-label':'appearance','show-names-label':'showNames'
  })) $(id).textContent=t()[label];
  $('search').placeholder=t().search;
  $('show-names').checked=showNames;
  $('elements').setAttribute('aria-label',t().categoryLabel);
  renderModes();
  canvas.setAttribute('aria-label',t().preview);
  document.querySelectorAll('[data-lang]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.lang===lang)));
  renderPicker();
  paint();
}

function renderModes() {
  $('modes').setAttribute('aria-label',t().modeLabel);
  $('modes').replaceChildren(...Object.entries(modes).map(([id,{labels}])=>{
    const button=document.createElement('button');
    button.type='button';
    button.dataset.mode=id;
    button.textContent=labels[lang==='ru'?0:1];
    button.setAttribute('aria-pressed',String(id===mode));
    button.onclick=()=>{
      if (mode===id) return;
      mode=id;
      active=activeByMode[mode];
      $('search').value='';
      actionMessage='';
      persist();
      localize();
      $('modes').querySelector('[aria-pressed=true]').focus({preventScroll:true});
    };
    return button;
  }));
}

function loadBadge([,,,,,src]) {
  return src ? imageFrom(src).catch(()=>null) : null;
}
$('search').addEventListener('input',renderPicker);
$('show-names').onchange=()=>{
  showNames=$('show-names').checked;
  persist();
  paint();
};
for (const input of cropInputs) {
  input.addEventListener('input',()=>{
    if (!selection[active]) return;
    adjustments[cropKey(active)] = cropInputs.map(control=>control.valueAsNumber);
    $('crop-reset').disabled = false;
    persist();
    paint();
  });
}
$('crop-reset').onclick=()=>{
  delete adjustments[cropKey(active)];
  persist();
  renderCropControls();
  paint();
};
$('appearance').onchange=()=>{
  appearanceSelections[active] = $('appearance').value;
  persist();
  renderCropControls();
  paint();
};
$('outfit').onchange=()=>{
  outfitSelections[characterKey(active)] = $('outfit').value;
  persist();
  renderCropControls();
  paint();
};
$('clear').onclick=()=>{
  selection[active]=null;
  actionMessage='';
  persist();
  renderPicker();
  paint();
};
document.querySelectorAll('[data-lang]').forEach(button=>{
  button.onclick=()=>{
    lang=languagePreference=button.dataset.lang;
    persist();
    localize();
  };
});
$('download').onclick=()=>{
  if (!ready || exporting) return;
  exporting=true;
  const fileMode=mode;
  const fileSize=canvas.width+'x'+canvas.height;
  updateStatus();
  try {
    canvas.toBlob(blob=>{
      if (blob) {
        const url=URL.createObjectURL(blob);
        const link=document.createElement('a');
        link.href=url;
        link.download='wuwa-favorites-'+fileMode+'-'+fileSize+'.png';
        document.body.append(link);
        link.click();
        link.remove();
        setTimeout(()=>URL.revokeObjectURL(url),30000);
      } else actionMessage='error';
      exporting=false;
      updateStatus();
    },'image/png');
  } catch {
    actionMessage='error';
    exporting=false;
    updateStatus();
  }
};
localize();
