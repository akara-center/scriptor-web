let token = '';
let expires = 0;
let identity;
const drive = 'https://www.googleapis.com/drive/v3/files';
const scopes = 'https://www.googleapis.com/auth/drive.readonly https://www.googleapis.com/auth/drive.file';

export async function connect(id) {
  id = id.trim();
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(id)) throw new Error('Потрібен OAuth Client ID для вебзастосунку Google.');
  identity ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.onload = resolve;
    script.onerror = () => reject(new Error('Не вдалося завантажити вхід Google.'));
    document.head.append(script);
  }).catch(error => { identity = null; throw error; });
  await identity;
  return new Promise((resolve,reject)=>{
    google.accounts.oauth2.initTokenClient({
      client_id:id,scope:scopes,
      callback: response => {
        if (!response.access_token || !google.accounts.oauth2.hasGrantedAllScopes(response,...scopes.split(' '))) {
          reject(new Error('Google не надав обидва дозволи для імпорту й експорту.')); return;
        }
        token=response.access_token;
        expires=Date.now()+Number(response.expires_in)*1000;
        resolve();
      },
      error_callback: () => reject(new Error('Вхід Google не завершено. Дозволь спливне вікно і повтори.'))
    }).requestAccessToken();
  });
}

async function request(url, options={}) {
  if (!token || Date.now()>=expires) throw new Error('Підключи Google у секції Google Docs і повтори дію.');
  const response=await fetch(url,{...options,headers:{...options.headers,Authorization:'Bearer '+token}});
  if(response.status===401) token='';
  if(!response.ok) throw new Error('Google Диск повернув код '+response.status+'. Перевір доступ, підключення й налаштування Drive API.');
  return response;
}

export async function readDoc(raw) {
  const match=/^https:\/\/docs\.google\.com\/document\/d\/([\w-]+)(?:[/?#]|$)/.exec(raw.trim());
  if (!match) throw new Error('Встав посилання на нативний Google-документ.');
  const endpoint=drive+'/'+match[1];
  const info=await (await request(endpoint+'?fields=name,mimeType,webViewLink')).json();
  if (info.mimeType!=='application/vnd.google-apps.document') throw new Error('Потрібен документ Google Docs.');
  const text=await (await request(endpoint+'/export?mimeType=text%2Fplain')).text();
  return {title:info.name,text,url:info.webViewLink};
}

export async function listTranscriptFiles(raw) {
  const match = /^https:\/\/drive\.google\.com\/drive\/(?:u\/\d+\/)?folders\/([\w-]+)(?:[/?#]|$)/.exec(raw.trim());
  if (!match) throw new Error('Встав посилання на папку Google Диска.');
  const files = [];
  let nextPageToken;
  do {
    const params = new URLSearchParams({
      q: "'" + match[1] + "' in parents and trashed = false",
      fields: 'nextPageToken,files(id,name,mimeType,webViewLink)',
      orderBy: 'name_natural', pageSize: '100'
    });
    if (nextPageToken) params.set('pageToken',nextPageToken);
    const page = await (await request(drive+'?'+params)).json();
    files.push(...page.files.filter(file => file.mimeType === 'application/vnd.google-apps.document' || /\.(?:txt|srt|vtt)$/i.test(file.name)));
    nextPageToken = page.nextPageToken;
  } while (nextPageToken);
  return files;
}

export async function readTranscriptFile(file) {
  const isDoc = file.mimeType === 'application/vnd.google-apps.document';
  const endpoint=drive+'/'+encodeURIComponent(file.id);
  const response=await request(endpoint+(isDoc?'/export?mimeType=text%2Fplain':'?alt=media'));
  return { title:isDoc?file.name:file.name.replace(/\.[^.]+$/,''), text:await response.text() };
}

export async function createDoc(title,parts) {
  const escape=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const body=parts.map(p=>{
    const text=escape(p.text);
    if(p.kind==='title') return '<h1>'+text+'</h1>';
    if(p.kind==='section') return '<h2>'+text+'</h2>';
    if(p.kind==='credit') return '<p><em>'+text+'</em></p>';
    if(p.kind==='topic') return '<h2 id="'+p.anchor+'">'+text+'</h2>';
    if(p.target) return '<p><a href="#'+p.target+'">'+text+'</a>'+(p.url?' · <a href="'+escape(p.url)+'">YouTube</a>':'')+'</p>';
    const marker=p.ref?'<strong style="background-color:#fff2cc">[Перевірити]</strong> ':'';
    const speaker=p.speaker?'<strong>'+escape(p.speaker)+':</strong> ':'';
    return (p.asideStart?'<p><strong>Поза темою</strong></p>':'')+'<p'+(p.ref?' id="'+p.ref+'"':'')+(p.aside?' style="color:#666666"':'')+'>'+marker+speaker+(p.kind==='list'?'• ':'')+text+'</p>';
  }).join('');
  const boundary='scriptor-'+crypto.randomUUID();
  const meta={name:title,mimeType:'application/vnd.google-apps.document'};
  const upload=new Blob([
    '--'+boundary+'\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n'+JSON.stringify(meta)+'\r\n',
    '--'+boundary+'\r\nContent-Type: text/html; charset=UTF-8\r\n\r\n<!doctype html><meta charset="utf-8">'+body+'\r\n--'+boundary+'--\r\n'
  ]);
  const data=await (await request('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=webViewLink,mimeType',{
    method:'POST',headers:{'Content-Type':'multipart/related; boundary='+boundary},body:upload
  })).json();
  if(data.mimeType!=='application/vnd.google-apps.document'||!/^https:\/\/docs\.google\.com\/document\//.test(data.webViewLink??'')) throw new Error('Google не повернув посилання на створений документ.');
  return data.webViewLink;
}
