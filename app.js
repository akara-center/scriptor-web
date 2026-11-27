import {parse,split,prompt,validate,assemble,filename,profiles} from './core.js';
import {documentParts,markdown,docx} from './export.js';
import {connect, readDoc, createDoc, listTranscriptFiles, readTranscriptFile} from './google.js';

const get = id => document.getElementById(id);
get('profile').onchange = () => { get('pause-label').hidden = get('profile').value !== 'session'; };
let queue = [];
let active;
let busy = false;

let importedDoc = null;
try { get('google-client').value = localStorage.getItem('scriptor.googleClient') || ''; } catch {}
get('connect-google').onclick = async () => {
  const status = get('google-status');
  try {
    status.textContent = 'Очікую підтвердження Google.';
    await connect(get('google-client').value);
    try { localStorage.setItem('scriptor.googleClient',get('google-client').value.trim()); } catch {}
    status.textContent = 'Google підключено для цієї вкладки.';
  } catch(error) { status.textContent=error.message; }
};
get('import-doc').onclick = async () => {
  try {
    const doc = await readDoc(get('doc-url').value);
    get('paste').value = doc.text;
    get('title').value = doc.title;
    get('source').value = '';
    get('paste').closest('details').open = true;
    importedDoc = doc;
    report('Імпортовано · '+doc.title);
  } catch(error) { report(error.message,true); }
};

function sourceUrl(raw) {
  if (!raw.trim()) return '';
  const url = new URL(raw);
  if (url.protocol !== 'https:' || !['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(url.hostname)) throw new Error('Вкажи HTTPS-посилання на YouTube.');
  return url.href;
}

function currentOptions() {
  const options = {profile:get('profile').value,mode:get('mode').value,format:get('format').value,pause:Number(get('pause').value)};
  if (!Number.isFinite(options.pause) || options.pause<1 || options.pause>600) throw new Error('Вкажи поріг від 1 до 600 секунд.');
  return options;
}

function inputJob(title, text, options) {
  const header = /^@youtube (https:\/\/[^\r\n]+)\r?\n/.exec(text);
  return {title,text:header ? text.slice(header[0].length) : text,source:header ? sourceUrl(header[1]) : '',...options};
}

get('import-folder').onclick = async () => {
  const button = get('import-folder');
  const status = get('folder-status');
  button.disabled = true;
  status.textContent = 'Читаю папку Google Диска.';
  try {
    const options = currentOptions();
    const files = await listTranscriptFiles(get('drive-folder').value);
    const pending = [];
    const failed = [];
    for (const file of files) {
      try {
        const {title,text} = await readTranscriptFile(file);
        if (!text.trim()) throw new Error('Порожній файл.');
        pending.push(inputJob(title,text,options));
      } catch { failed.push(file.name); }
    }
    queue.push(...pending);
    status.textContent = 'Додано до черги: '+pending.length+'.' + (failed.length ? ' Не вдалося імпортувати: '+failed.join(', ')+'.' : '');
    if (pending.length && !active && !busy) await run();
  } catch (error) { status.textContent = error.message; }
  finally { button.disabled = false; }
};

get('start').onclick = async () => {
  try {
    const options = currentOptions();
    const pending = [];
    for (const file of get('files').files) {
      const text = await file.text();
      pending.push(inputJob(file.name.replace(/\.[^.]+$/,''),text,options));
    }
    if (get('paste').value.trim()) {
      if (!get('title').value.trim()) throw new Error('Вкажи назву вставленого транскрипту.');
      pending.push({title:get('title').value.trim(),text:get('paste').value,source:sourceUrl(get('source').value),googleSource:importedDoc?.title===get('title').value.trim()?importedDoc.url:'',...options});
    }
    if (!pending.length) throw new Error('Додай файли або встав текст.');
    queue.push(...pending);
    get('files').value='';
    get('paste').value='';
    get('title').value='';
    get('source').value='';
    importedDoc=null;
    if (!active && !busy) await run();
  } catch(error) { report(error.message,true); }
};

function report(message,error=false) {
  get('work').hidden=false;
  get('status').classList.toggle('error',error);
  get('status').textContent=message;
}

function accept(value) {
  const marks=validate(value,active.chunks[active.index],active.profile);
  active.marks.push(...marks);
  for (const mark of marks) for (const turn of mark.turns) if (turn.speaker.trim()) active.speakers.add(turn.speaker.trim());
  active.index++;
}

async function finish() {
  const parts=documentParts(active.title,assemble(active.rows,active.marks,active.profile,active.pause),active.source);
  const link=document.createElement('a');
  if (active.format==='docs') {
    link.href=await createDoc(active.title,parts);
    link.target='_blank';
    link.rel='noopener';
    link.textContent=active.title+' · Google Docs';
  } else {
    const blob=active.format==='docx'?docx(parts):new Blob([markdown(parts)],{type:'text/markdown;charset=utf-8'});
    link.href=URL.createObjectURL(blob);
    link.download=filename(active.title)+'.'+active.format;
    link.textContent=link.download;
  }
  const item=document.createElement('li');
  item.append(link);
  if(active.mode==='local') item.append(' · технічне очищення');
  get('results').append(item);
  get('output').hidden=false;
}

async function run() {
  if(busy) return;
  busy=true;
  get('resume').hidden=true;
  try {
    while (active || queue.length) {
      if (!active) {
        const job=queue.shift();
        const rows=parse(job.text);
        if (!rows.length) { report('Порожній транскрипт · '+job.title,true); continue; }
        active={...job,rows,chunks:split(rows),index:0,marks:[],speakers:new Set()};
      }
      get('manual').hidden=true;
      get('progress').max=active.chunks.length;
      get('progress').value=active.index;
      while(active.index<active.chunks.length) {
        report(active.title+' · '+profiles[active.profile]+' · '+(active.index+1)+' / '+active.chunks.length);
        const instruction=prompt(active.profile,active.chunks[active.index],active.chunks[active.index-1]?.slice(-6)??[],[...active.speakers]);
        if(active.mode==='manual') {
          get('prompt').value=instruction;
          get('manual').hidden=false;
          return;
        }
        active.index++;
        get('progress').value=active.index;
      }
      await finish();
      report('Готово · '+active.title);
      active=null;
    }
  } catch(error) {
    report(error.message,true);
    get('resume').hidden=false;
  } finally { busy=false; }
}

get('copy').onclick=async()=>{
  try { await navigator.clipboard.writeText(get('prompt').value); }
  catch {get('prompt').select();}
};
get('apply').onclick=async()=>{
  if(!active || busy) return;
  try { accept(get('answer').value); get('answer').value=''; await run(); }
  catch(error){ report(error.message,true); }
};
get('resume').onclick=run;
