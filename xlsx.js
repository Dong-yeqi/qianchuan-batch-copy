import {fields,six} from './model.js';

// Tiny uncompressed ZIP writer for a single offline Office Open XML worksheet.
const utf8 = new TextEncoder();
function zip(files) {
  const parts=[], directory=[];
  let offset=0;
  function pack(...nums){
    const bytes=[];
    for (const n of nums) {
      if(Array.isArray(n)) bytes.push(n[0]&255,(n[0]>>>8)&255,(n[0]>>>16)&255,(n[0]>>>24)&255);
      else bytes.push(n&255,(n>>>8)&255);
    }
    return Uint8Array.from(bytes);
  }
  for(const [path,xml] of Object.entries(files)){
    const name=utf8.encode(path), bytes=utf8.encode(xml);
    let crc=-1;
    for (const b of bytes) {
      crc ^= b;
      for(let i=0;i<8;i++) crc=(crc>>>1)^((crc&1)?0xedb88320:0);
    }
    const meta=[20,0,0,0,33,[~crc],[bytes.length],[bytes.length],name.length,0];
    const header=pack([0x04034b50],...meta);
    parts.push(header,name,bytes);
    directory.push(pack([0x02014b50],20,...meta,0,0,0,[0],[offset]),name);
    offset+=header.length+name.length+bytes.length;
  }
  const n=directory.length/2;
  return new Blob([...parts,...directory,pack([0x06054b50],0,0,n,n,[directory.reduce((v,d)=>v+d.length,0)],[offset],0)],
    {type:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
}
const xml=s=>String(s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
export function workbook(date,word,records,legacy=false){
  const ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const relationships=items=>'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+
    items.map(([type,path],i)=>'<Relationship Id="rId'+(i+1)+'" Type="'+rel+'/'+type+'" Target="'+path+'"/>').join('')+'</Relationships>';
  const rows=[['日期','关键词','账户名称','账户 ID',...fields,legacy?'旧版 项数':'匹配计划数','统计范围','ROI 来源'],...records.map(r=>
    [date,word,r.name,r.id,...six(r).map(Number),legacy?r.used:(r.count??''),legacy?'旧版 / 共 '+r.count+' 项':'网页搜索合计',legacy && r.derived?'旧版 成交金额 ÷ 消耗':'整体支付 ROI'])];
  const sheet=rows.map((row,i)=>'<row r="'+(i+1)+'" ht="22" customHeight="1">'+row.map((v,j)=>{
    const ref=String.fromCharCode(j+65)+(i+1);
    if(typeof v==='number') return '<c r="'+ref+'" s="'+([4,7,8].includes(j)?2:j===9?3:0)+'"><v>'+v+'</v></c>';
    return '<c r="'+ref+'" t="inlineStr" s="'+(i?0:1)+'"><is><t>'+xml(v)+'</t></is></c>';
  }).join('')+'</row>').join('');
  return zip({
    '[Content_Types].xml':'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/></Types>',
    '_rels/.rels':relationships([['officeDocument','xl/workbook.xml']]),
    'xl/workbook.xml':'<workbook xmlns="'+ns+'" xmlns:r="'+rel+'"><sheets><sheet name="'+(legacy?'旧版':'搜索合计')+'" sheetId="1" r:id="rId1"/></sheets></workbook>',
    'xl/_rels/workbook.xml.rels':relationships([['worksheet','worksheets/sheet1.xml'],['styles','styles.xml']]),
    'xl/styles.xml':'<styleSheet xmlns="'+ns+'"><numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.000"/></numFmts><fonts count="2"><font><sz val="11"/><name val="Microsoft YaHei"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Microsoft YaHei"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF076958"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFill="1" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="2" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
    'xl/worksheets/sheet1.xml':'<worksheet xmlns="'+ns+'"><sheetViews><sheetView workbookViewId="0"><pane xSplit="4" ySplit="1" topLeftCell="E2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews><cols>'+
      [date.includes(' 至 ')?30:15,19,34,23,16,11,11,16,16,10,15,26,27].map((w,i)=>'<col min="'+(i+1)+'" max="'+(i+1)+'" width="'+w+'" customWidth="1"/>').join('')+'</cols><sheetData>'+sheet+'</sheetData><autoFilter ref="A1:M'+rows.length+'"/></worksheet>'
  });
}