import { clock } from './core.js';

const md = value => value.replace(/[\\`*_\[\]<>]/g, '\\$&');
const urlAt = (source, time) => {
  if (!source || time == null) return '';
  const url = new URL(source);
  url.searchParams.set('t', Math.floor(time) + 's');
  return url.href;
};

export function documentParts(title, result, source) {
  const topics = result.entries.filter(e => e.kind === 'topic');
  topics.forEach((entry, i) => { entry.anchor = 'topic-' + (i + 1); });
  return [
    {kind:'title',text:title},
    ...(topics.length ? [{kind:'section',text:'Зміст'}, ...topics.map(e => ({kind:'link',text:e.text,target:e.anchor}))] : []),
    ...(result.checks.length ? [{kind:'section',text:'Перевірити'}, ...result.checks.map(e => ({
      kind:'check',text:(e.time == null ? 'Рядок '+e.row : clock(e.time))+' · '+e.text.slice(0,140),
      target:e.id,url:urlAt(source,e.time)
    }))] : []),
    ...result.entries.map((e,i) => ({...e, asideStart:e.aside && !result.entries[i-1]?.aside})),
    {kind:'credit',text:'Оформлено у Scriptor'}
  ];
}

export function markdown(parts) {
  return parts.map(p => {
    const title = md(p.text);
    if (p.kind === 'title') return '# ' + title;
    if (p.kind === 'section') return '## ' + title;
    if (p.kind === 'credit') return '---\n\n*' + title + '*';
    if (p.kind === 'topic') return '<a id="' + p.anchor + '"></a>\n\n## ' + title;
    if (p.kind === 'link' || p.kind === 'check') return '- [' + title + '](#' + p.target + ')' + (p.url ? ' · [YouTube](' + p.url + ')' : '');
    const text = (p.ref ? '<a id="' + p.ref + '"></a>**[Перевірити]** ' : '') +
      (p.speaker ? '**' + md(p.speaker) + ':** ' : '') + title;
    return (p.asideStart ? '> **Поза темою**\n>\n' : '') + (p.aside ? '> ' : '') + (p.kind === 'list' ? '- ' : '') + text;
  }).join('\n\n') + '\n';
}

const xml = value => String(value).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[char]));
const encoder = new TextEncoder();
const w = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const r = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rel = 'http://schemas.openxmlformats.org/package/2006/relationships';
const docType = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml';

function zip(files) {
  const data = [];
  const directory = [];
  let offset = 0;
  for (const [name, value] of Object.entries(files)) {
    const path = encoder.encode(name);
    const bytes = encoder.encode(value);
    let crc = -1;
    for (const byte of bytes) {
      crc ^= byte;
      for (let j = 0; j < 8; j++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
    const header = new Uint8Array(30);
    const local = new DataView(header.buffer);
    local.setUint32(0,0x04034b50,true);
    local.setUint16(4,20,true);
    local.setUint16(12,33,true);
    local.setUint32(14,~crc,true);
    local.setUint32(18,bytes.length,true);
    local.setUint32(22,bytes.length,true);
    local.setUint16(26,path.length,true);
    const dir = new Uint8Array(46);
    const central = new DataView(dir.buffer);
    central.setUint32(0,0x02014b50,true);
    central.setUint16(4,20,true);
    dir.set(header.slice(4,30),6);
    central.setUint32(42,offset,true);
    data.push(header,path,bytes);
    directory.push(dir,path);
    offset += header.length+path.length+bytes.length;
  }
  const end = new Uint8Array(22);
  const footer = new DataView(end.buffer);
  footer.setUint32(0,0x06054b50,true);
  footer.setUint16(8,directory.length/2,true);
  footer.setUint16(10,directory.length/2,true);
  footer.setUint32(12,directory.reduce((sum,part)=>sum+part.length,0),true);
  footer.setUint32(16,offset,true);
  return new Blob([...data,...directory,end],{type:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
}

export function docx(parts) {
  const links = [];
  const run = (text,properties='') => '<w:r>'+(properties?'<w:rPr>'+properties+'</w:rPr>':'')+'<w:t xml:space="preserve">'+xml(text)+'</w:t></w:r>';
  const body = parts.map((p,i) => {
    const bookmark = (p.anchor || p.ref || '').replace(/-/g,'_');
    const start = bookmark ? '<w:bookmarkStart w:id="'+i+'" w:name="'+bookmark+'"/>' : '';
    const end = bookmark ? '<w:bookmarkEnd w:id="'+i+'"/>' : '';
    let content;
    if (p.target) {
      content = '<w:hyperlink w:anchor="'+p.target.replace(/-/g,'_')+'">'+run(p.text,'<w:color w:val="175CD3"/><w:u w:val="single"/>')+'</w:hyperlink>';
      if (p.url) {
        links.push(p.url);
        content += '<w:hyperlink r:id="rId'+links.length+'">'+run(' · YouTube','<w:color w:val="175CD3"/>')+'</w:hyperlink>';
      }
    } else {
      const font = p.kind === 'title' ? '<w:b/><w:sz w:val="38"/>' : ['topic','section'].includes(p.kind) ? '<w:b/><w:sz w:val="30"/>' : p.kind === 'credit' ? '<w:i/><w:color w:val="52665C"/>' : p.aside ? '<w:color w:val="666666"/>' : '';
      content = (p.ref ? run('[Перевірити] ','<w:b/><w:highlight w:val="yellow"/>') : '') +
        (p.speaker ? run(p.speaker+': ','<w:b/>') : '') + run((p.kind==='list'?'• ':'')+p.text,font);
    }
    return (p.asideStart?'<w:p>'+run('Поза темою','<w:b/>')+'</w:p>':'')+'<w:p>'+start+content+end+'</w:p>';
  }).join('');
  return zip({
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="'+docType+'"/></Types>',
    '_rels/.rels':'<Relationships xmlns="'+rel+'"><Relationship Id="rId1" Type="'+r+'/officeDocument" Target="word/document.xml"/></Relationships>',
    'word/_rels/document.xml.rels':'<Relationships xmlns="'+rel+'">'+links.map((url,i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+r+'/hyperlink" Target="'+xml(url)+'" TargetMode="External"/>').join('')+'</Relationships>',
    'word/document.xml':'<w:document xmlns:w="'+w+'" xmlns:r="'+r+'"><w:body>'+body+'<w:sectPr/></w:body></w:document>'
  });
}
