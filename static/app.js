(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const state = {
    datasets: [], activeId: null, builderId: null, selected: [], filters: [], filterLogic: 'AND',
    sortField: '', sortOrder: 'asc', exports: JSON.parse(localStorage.getItem('tdes_exports') || '[]'),
    templates: JSON.parse(localStorage.getItem('tdes_templates') || '[]'), connectorToken: '', connectorReady: false, connectorPort: 9000, backupSelection: null, backupScan: null, workingBackup: null
  };
  const entityTags = new Set([
    'VOUCHER','LEDGER','GROUP','STOCKITEM','STOCKGROUP','STOCKCATEGORY','UNIT','GODOWN','COSTCENTRE','COSTCATEGORY',
    'COMPANY','BUDGET','CURRENCY','EMPLOYEE','PAYROLLVOUCHER','BATCHALLOCATIONS.LIST','BILLALLOCATIONS.LIST',
    'LEDGERENTRIES.LIST','ALLLEDGERENTRIES.LIST','INVENTORYENTRIES.LIST','STOCKITEMNAME.LIST','ADDRESS.LIST'
  ]);
  const entityNames = {
    VOUCHER:'Vouchers', LEDGER:'Ledgers', GROUP:'Groups', STOCKITEM:'Stock items', STOCKGROUP:'Stock groups',
    STOCKCATEGORY:'Stock categories', UNIT:'Units', GODOWN:'Godowns', COSTCENTRE:'Cost centres', COSTCATEGORY:'Cost categories',
    LEDGERENTRIESLIST:'Ledger entries', ALLLEDGERENTRIESLIST:'All ledger entries', INVENTORYENTRIESLIST:'Inventory entries',
    BILLALLOCATIONS_LIST:'Bill allocations', BATCHALLOCATIONS_LIST:'Batch allocations'
  };
  const opLabels = {eq:'Equals',neq:'Does not equal',contains:'Contains',notcontains:'Does not contain',starts:'Starts with',ends:'Ends with',gt:'Greater than',lt:'Less than',between:'Between',blank:'Is blank',notblank:'Is not blank',in:'In list',notin:'Not in list'};

  function escapeText(v) { return String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
  function prettyTag(s) { return String(s).replace(/\.LIST$/i, ' List').replace(/_/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[.]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase().replace(/\b\w/g, c => c.toUpperCase()); }
  function tagKey(s) { return String(s).toUpperCase().replace(/[^A-Z0-9.]/g, ''); }
  function coerce(value, field='') {
    const s = String(value ?? '').trim();
    if (!s) return '';
    if (/DATE|PERIOD|GSTIN|PAN|PINCODE|POSTAL|PHONE|MOBILE|ACCOUNTNUMBER|VOUCHERNUMBER|REFERENCE/i.test(field)) return s;
    if (/^[-+]?\d+(\.\d+)?$/.test(s) && !/^[-+]?0\d+/.test(s)) {
      const n = Number(s); if (Number.isFinite(n)) return n;
    }
    return s;
  }
  function addValue(obj, key, value) {
    if (value === '') return;
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      const old = obj[key]; obj[key] = Array.isArray(old) ? [...old, value].join(' | ') : `${old} | ${value}`;
    } else obj[key] = value;
  }
  function flattenElement(el, prefix='', out={}) {
    const attrs = Array.from(el.attributes || []);
    for (const a of attrs) addValue(out, `${prefix ? prefix + '.' : ''}@${a.name}`, a.value);
    const kids = Array.from(el.children || []);
    const name = el.localName || el.nodeName;
    if (!kids.length) {
      const val = (el.textContent || '').trim();
      if (val) addValue(out, prefix || name, coerce(val, prefix || name));
      return out;
    }
    const groups = new Map();
    for (const k of kids) { const nm = k.localName || k.nodeName; if (!groups.has(nm)) groups.set(nm, []); groups.get(nm).push(k); }
    for (const [nm, nodes] of groups) {
      const key = prefix ? `${prefix}.${nm}` : nm;
      for (const node of nodes) flattenElement(node, key, out);
    }
    const ownText = Array.from(el.childNodes).filter(n => n.nodeType === Node.TEXT_NODE).map(n => n.nodeValue.trim()).filter(Boolean).join(' ');
    if (ownText) addValue(out, prefix || name, coerce(ownText, prefix || name));
    return out;
  }
  function parentContext(el) {
    const context = {}; let p = el.parentElement; let depth = 0;
    while (p && depth < 3) {
      const pName = p.localName || p.nodeName;
      for (const child of Array.from(p.children || [])) {
        if (child.children.length === 0) {
          const val = (child.textContent || '').trim();
          if (val) context[`Parent${depth + 1}.${pName}.${child.localName || child.nodeName}`] = coerce(val, child.localName || child.nodeName);
        }
      }
      p = p.parentElement; depth++;
    }
    return context;
  }
  function parseTallyXml(text, filename) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.querySelector('parsererror')) throw new Error('The XML file could not be parsed. Please use a valid Tally XML export.');
    const buckets = new Map();
    function walk(parent, path) {
      const groups = new Map();
      for (const child of Array.from(parent.children || [])) {
        const nm = child.localName || child.nodeName;
        if (!groups.has(nm)) groups.set(nm, []); groups.get(nm).push(child);
      }
      for (const [nm, nodes] of groups) {
        const key = `${path}/${nm}`;
        const recognized = entityTags.has(tagKey(nm));
        if (nodes.length > 1 || recognized) {
          if (!buckets.has(key)) buckets.set(key, { path:key, tag:nm, nodes:[] });
          buckets.get(key).nodes.push(...nodes);
        }
        for (const node of nodes) walk(node, key);
      }
    }
    const root = doc.documentElement;
    walk(root, `/${root.localName || root.nodeName}`);
    const datasets = [];
    for (const bucket of buckets.values()) {
      if (!bucket.nodes.length) continue;
      const records = bucket.nodes.map(node => ({...parentContext(node), ...flattenElement(node)}));
      const clean = records.filter(r => Object.keys(r).length);
      if (!clean.length) continue;
      const tag = bucket.tag;
      const nice = entityNames[tagKey(tag)] || prettyTag(tag);
      const pathParts = bucket.path.split('/').filter(Boolean);
      const parent = pathParts.length > 2 ? prettyTag(pathParts[pathParts.length - 2]) : '';
      datasets.push({id:makeId(),key:bucket.path,category:nice,name:`${nice}${parent && !entityNames[tagKey(tag)] ? ` · ${parent}` : ''}`,source:filename,records:clean,fields:unique(Object.keys(clean.reduce((a,r)=>Object.assign(a,r),{})))});
    }
    if (!datasets.length) {
      const record = flattenElement(root);
      if (Object.keys(record).length) datasets.push({id:makeId(),key:'/ROOT',category:'XML records',name:'XML records',source:filename,records:[record],fields:Object.keys(record)});
    }
    return datasets;
  }
  function parseCsv(text, filename) {
    const first = (text.split(/\r?\n/,1)[0] || '');
    const delimiter = [',',';','\t','|'].sort((a,b) => first.split(b).length - first.split(a).length)[0];
    const rows = []; let row = [], cell = '', quoted = false;
    for (let i=0;i<text.length;i++) {
      const c=text[i];
      if (c==='"') { if (quoted && text[i+1]==='"') { cell+='"'; i++; } else quoted=!quoted; }
      else if (!quoted && c===delimiter) { row.push(cell); cell=''; }
      else if (!quoted && (c==='\n' || c==='\r')) { if (c==='\r' && text[i+1]==='\n') i++; row.push(cell); if (row.some(v=>v!=='')) rows.push(row); row=[]; cell=''; }
      else cell+=c;
    }
    row.push(cell); if (row.some(v=>v!=='')) rows.push(row);
    if (rows.length < 2) throw new Error('The CSV file must contain a header row and at least one data row.');
    const headers = rows[0].map((h,i)=>String(h).replace(/^\uFEFF/,'').trim() || `Column ${i+1}`);
    const records = rows.slice(1).map(r=>{const o={};headers.forEach((h,i)=>o[h]=coerce(r[i]??'',h));return o;}).filter(o=>Object.values(o).some(v=>v!==''));
    return [{id:makeId(),key:'/CSV',category:'CSV data',name:filename,source:filename,records,fields:headers}];
  }
  function unique(arr) { return [...new Set(arr)]; }
  function makeId() { return 'ds_' + Math.random().toString(36).slice(2,10) + Date.now().toString(36).slice(-4); }
  function countRecords() { return state.datasets.reduce((n,d)=>n+d.records.length,0); }
  function allFields(ds) { return ds ? ds.fields : []; }
  function byId(id) { return state.datasets.find(d=>d.id===id); }
  function showToast(message) { const t=$('toast');t.textContent=message;t.classList.add('show');clearTimeout(showToast.timer);showToast.timer=setTimeout(()=>t.classList.remove('show'),3200); }
  function niceNumber(n) { return Number(n||0).toLocaleString('en-IN'); }
  function labelValue(v) { if (v===null||v===undefined) return ''; if (typeof v==='object') return JSON.stringify(v); return String(v); }
  function saveLocal(key,value) { try { localStorage.setItem(key,JSON.stringify(value)); } catch(e) { showToast('Browser storage is full. Export history or template was not saved.'); } }

  async function importFiles(files) {
    if (!files || !files.length) return;
    $('importMessage').textContent = 'Reading files locally…';
    let added=0, errors=[];
    for (const file of files) {
      try {
        if (file.size > 100*1024*1024) throw new Error('File exceeds the 100 MB per-file limit.');
        const ext=file.name.split('.').pop().toLowerCase(); let ds=[];
        if (ext==='xml') ds=parseTallyXml(await file.text(),file.name);
        else if (ext==='csv') ds=parseCsv(await file.text(),file.name);
        else if (ext==='xlsx'||ext==='xlsm') {
          const sheets=await window.OfficeIO.readXlsx(file);
          ds=sheets.map(s=>({id:makeId(),key:`/XLSX/${s.name}`,category:'Excel worksheet',name:s.name,source:file.name,records:s.records,fields:s.records.length?Object.keys(s.records.reduce((a,r)=>Object.assign(a,r),{})):[]}));
        } else throw new Error('Unsupported file type. Choose XML, XLSX, XLSM or CSV.');
        state.datasets.push(...ds); added+=ds.length;
      } catch(err) { errors.push(`${file.name}: ${err.message}`); }
    }
    if (!state.activeId && state.datasets.length) state.activeId=state.datasets[0].id;
    if (!state.builderId && state.datasets.length) state.builderId=state.datasets[0].id;
    renderAll();
    const msg=errors.length ? `${added} data source(s) loaded. ${errors.join(' · ')}` : `${added} data source(s) loaded successfully.`;
    $('importMessage').textContent=msg;
    if (added) showToast(`${added} data source(s) are ready to explore.`);
  }

  const localConnectorBase = 'http://127.0.0.1:8765';
  function setConnectorStatus(message, kind='') {
    const el=$('connectorStatus'); if(!el)return;
    el.className=`connector-status ${kind}`.trim();
    el.innerHTML=`<span class="status-dot"></span>${escapeText(message)}`;
  }
  async function localConnectorFetch(path, options={}) {
    const init={...options,mode:'cors',cache:'no-store'};
    // Chrome 142+ asks for permission before a public HTTPS site can contact localhost.
    // targetAddressSpace identifies this request as loopback where supported.
    init.targetAddressSpace='loopback';
    return fetch(new Request(`${localConnectorBase}${path}`,init));
  }
  async function connectorPost(path, payload={}) {
    const token=$('connectorToken').value.trim();
    if(!token) throw new Error('Start the Windows connector and paste its pairing code first.');
    const resp=await localConnectorFetch(path,{method:'POST',headers:{'Content-Type':'application/json','X-TDE-Token':token},body:JSON.stringify(payload)});
    const data=await resp.json().catch(()=>({}));
    if(!resp.ok||!data.ok) throw new Error(data.error||`Local connector returned HTTP ${resp.status}.`);
    return data;
  }
  function setBackupText(message, kind='') {
    const el=$('backupSelection'); if(!el)return;
    el.className=`backup-selection ${kind}`.trim(); el.textContent=message;
  }
  async function pickBackup(kind) {
    try {
      setBackupText(kind==='folder'?'Opening a Windows folder picker…':'Opening a Windows backup-file picker…');
      const data=await connectorPost('/api/backup/pick',{kind});
      if(data.cancelled){setBackupText('Selection cancelled. Choose a backup folder or archive when ready.');return;}
      state.backupSelection={path:data.path,kind:data.kind,name:data.name};state.backupScan=null;state.workingBackup=null;
      $('scanBackupBtn').disabled=false;$('prepareBackupBtn').disabled=true;$('backupScanResult').innerHTML='';$('backupNextSteps').innerHTML='';
      setBackupText(`${data.kind==='folder'?'Folder':'Backup archive'} selected: ${data.path}`,'');
    } catch(err){setBackupText(err.message||'Could not select the backup.','backup-warning');}
  }
  async function scanBackup() {
    if(!state.backupSelection)return;
    $('scanBackupBtn').disabled=true;$('backupScanResult').textContent='Scanning folder/file names on this PC…';
    try {
      const data=await connectorPost('/api/backup/scan',{path:state.backupSelection.path,kind:state.backupSelection.kind});
      state.backupScan=data;state.workingBackup=null;$('prepareBackupBtn').disabled=false;
      let html=`<div class="backup-scan-card"><strong>${escapeText(data.summary||'Backup scan complete')}</strong><div class="backup-stat-row">`;
      (data.stats||[]).forEach(x=>html+=`<span class="backup-stat">${escapeText(x)}</span>`);
      html+='</div>';
      if(data.companyFolders&&data.companyFolders.length){html+='<p><strong>Detected company folders:</strong> '+data.companyFolders.map(x=>`<code>${escapeText(x.name)}</code> (${escapeText(String(x.relevantFiles))} recognised files)`).join(' · ')+'</p>';}
      if(data.fileTypes&&data.fileTypes.length){html+='<p><strong>Detected file types:</strong> '+data.fileTypes.map(escapeText).join(', ')+'</p>';}
      if(data.warning)html+=`<div class="backup-warning">${escapeText(data.warning)}</div>`;
      if(data.note)html+=`<p>${escapeText(data.note)}</p>`;
      html+='</div>';$('backupScanResult').innerHTML=html;
    } catch(err){$('backupScanResult').innerHTML=`<div class="backup-warning">${escapeText(err.message||'Backup scan failed.')}</div>`;}
    finally{$('scanBackupBtn').disabled=false;}
  }
  async function prepareBackup() {
    if(!state.backupSelection||!state.backupScan)return;
    $('prepareBackupBtn').disabled=true;$('backupNextSteps').textContent='Creating a separate local working copy. The original backup will not be changed…';
    try {
      const data=await connectorPost('/api/backup/prepare',{path:state.backupSelection.path,kind:state.backupSelection.kind});
      state.workingBackup=data;
      if(data.kind==='folder'){
        $('backupNextSteps').innerHTML=`<div class="backup-success"><strong>Working copy created.</strong><br>Working data path: <code>${escapeText(data.workingDataPath)}</code></div><ol><li>Click <strong>Open TallyPrime</strong>.</li><li>In TallyPrime, open <strong>Alt+Y → Data → Data Path</strong> (menu wording may vary by release).</li><li>Set the data path to the working path shown above and load the company.</li><li>Return here, paste the pairing code if needed, and click <strong>Test Tally connection</strong>.</li><li>Use the Tally data extraction section to import the required data.</li></ol><p>The original source folder has not been changed.</p>`;
      } else {
        $('backupNextSteps').innerHTML=`<div class="backup-success"><strong>Archive copied safely (${Number(data.archiveSegmentCount||1)} file segment(s)).</strong><br>Archive source folder: <code>${escapeText(data.archiveFolderPath)}</code><br>Restore destination: <code>${escapeText(data.restoreDataPath)}</code></div><ol><li>Click <strong>Open TallyPrime</strong>.</li><li>In TallyPrime, open <strong>Alt+Y → Data → Restore</strong> or <strong>Backup & Restore → Restore</strong>, depending on your release.</li><li>Select the copied archive from the source folder shown above.</li><li>Restore it to the destination shown above. Do not overwrite your live company.</li><li>Load the restored company, return here and click <strong>Test Tally connection</strong>.</li><li>Import the required Tally data and export it in your chosen format.</li></ol><p>TallyPrime performs the native restore; this tool does not decode or rewrite archive contents.</p>`;
      }
      showToast('A separate working copy was prepared on this PC.');
    } catch(err){$('backupNextSteps').innerHTML=`<div class="backup-warning">${escapeText(err.message||'Could not create working copy.')}</div>`;$('prepareBackupBtn').disabled=false;}
  }
  async function launchTally() {
    try { const data=await connectorPost('/api/launch-tally',{});setBackupText(data.message||'TallyPrime launch requested.');showToast('Tally launch request sent.'); }
    catch(err){setBackupText(err.message||'Could not launch TallyPrime.','backup-warning');}
  }

  async function checkTallyConnector() {
    const token=$('connectorToken').value.trim();
    const port=Number($('tallyPort').value||9000);
    if(!token){setConnectorStatus('Paste the local pairing code displayed in the Windows connector window.','bad');return;}
    if(!Number.isInteger(port)||port<1||port>65535){setConnectorStatus('Enter a valid Tally HTTP port (normally 9000).','bad');return;}
    setConnectorStatus('Checking the local connector and asking Tally for a read-only ledger list…');
    $('connectorCheckBtn').disabled=true;
    try {
      const resp=await localConnectorFetch('/api/check',{method:'POST',headers:{'Content-Type':'application/json','X-TDE-Token':token},body:JSON.stringify({tallyPort:port})});
      const data=await resp.json().catch(()=>({}));
      if(!resp.ok||!data.ok)throw new Error(data.error||`Connector returned HTTP ${resp.status}.`);
      state.connectorToken=token;state.connectorPort=port;state.connectorReady=true;
      $('tallyImportBtn').disabled=false;
      setConnectorStatus(`Connected to Tally at 127.0.0.1:${port}. ${data.ledgerCount||0} ledger record(s) detected. The currently loaded Tally company will be used.`, 'good');
    } catch(err) {
      state.connectorReady=false;state.connectorToken='';$('tallyImportBtn').disabled=true;
      let message=err.message||'Connection failed.';
      if(message.includes('Failed to fetch')||message.includes('fetch')) message='Could not reach the local connector. Confirm it is running, allow Local/Loopback Network access for this website in Chrome, and try again.';
      setConnectorStatus(message,'bad');
    } finally {$('connectorCheckBtn').disabled=false;}
  }
  function dateForTally(value) {
    if(!value)return '';
    const [y,m,d]=value.split('-').map(Number);
    if(!y||!m||!d)return '';
    const months=['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    return `${d}-${months[m-1]}-${y}`;
  }
  async function importFromTally() {
    if(!state.connectorReady||!state.connectorToken){setConnectorStatus('Test the Tally connection first.','bad');return;}
    const type=$('tallyExportType').value;
    const fromDate=dateForTally($('tallyFromDate').value),toDate=dateForTally($('tallyToDate').value);
    if(['dayBook','salesRegister','purchaseRegister','receiptRegister','paymentRegister','journalRegister'].includes(type)&&(!fromDate||!toDate)){setConnectorStatus('Select both From date and To date before importing Day Book vouchers.','bad');return;}
    if(fromDate&&toDate&&new Date($('tallyFromDate').value)>new Date($('tallyToDate').value)){setConnectorStatus('From date cannot be later than To date.','bad');return;}
    const labels={allMasters:'All masters',ledgers:'Ledger masters',groups:'Groups',stockItems:'Stock items',stockGroups:'Stock groups',stockCategories:'Stock categories',units:'Units of measure',godowns:'Godowns',costCentres:'Cost centres',voucherTypes:'Voucher types',dayBook:'Day Book vouchers',salesRegister:'Sales Register',purchaseRegister:'Purchase Register',receiptRegister:'Receipt Register',paymentRegister:'Payment Register',journalRegister:'Journal Register',trialBalance:'Trial Balance'};
    $('tallyImportBtn').disabled=true;$('tallyImportMessage').textContent=`Requesting ${labels[type]} from the company currently open in Tally…`;
    try {
      const resp=await localConnectorFetch('/api/export',{method:'POST',headers:{'Content-Type':'application/json','X-TDE-Token':state.connectorToken},body:JSON.stringify({type,tallyPort:state.connectorPort,fromDate,toDate})});
      const body=await resp.text();
      if(!resp.ok){let detail=body;try{detail=JSON.parse(body).error||body;}catch{}throw new Error(detail||`Tally export failed (HTTP ${resp.status}).`);}
      if(!body.trim())throw new Error('Tally returned an empty response. Check that the company is open and try again.');
      const ds=parseTallyXml(body,`Live Tally · ${labels[type]}`);
      const usable=ds.filter(d=>d.records.length&&d.fields.length);
      if(!usable.length)throw new Error('Tally responded, but no repeated data records were found in this report. Try another data type or verify the report in Tally.');
      state.datasets.push(...usable);
      if(!state.activeId)state.activeId=usable[0].id;
      if(!state.builderId)state.builderId=usable[0].id;
      renderAll();
      const total=usable.reduce((n,d)=>n+d.records.length,0);
      $('tallyImportMessage').textContent=`Imported ${total.toLocaleString('en-IN')} record(s) across ${usable.length} data source(s) from Tally. Data was returned directly to this browser.`;
      setConnectorStatus(`Tally connection active at 127.0.0.1:${state.connectorPort}.`, 'good');
      showToast(`${labels[type]} imported from Tally.`);
    } catch(err) {
      $('tallyImportMessage').textContent=err.message||'Tally export failed.';
      setConnectorStatus(err.message||'Tally export failed.','bad');
    } finally {$('tallyImportBtn').disabled=!state.connectorReady;}
  }

  function renderStats() {
    $('statSources').textContent=niceNumber(state.datasets.length);
    $('statRecords').textContent=niceNumber(countRecords());
    $('statFields').textContent=niceNumber(unique(state.datasets.flatMap(d=>d.fields)).length);
    $('statExports').textContent=niceNumber(state.exports.length);
    $('sourceCount').textContent=state.datasets.length;
  }
  function renderDashboardSources() {
    const host=$('dashboardSources');
    if (!state.datasets.length) { host.className='empty-state compact-empty';host.innerHTML='<div class="empty-icon">▧</div><strong>No data imported yet</strong><span>Import a file to see its available data categories here.</span>';return; }
    host.className='source-list';
    host.innerHTML=state.datasets.map(d=>`<button data-dataset="${d.id}"><span>${escapeText(d.name)}</span><span>${niceNumber(d.records.length)} rows</span></button>`).join('');
    host.querySelectorAll('[data-dataset]').forEach(b=>b.addEventListener('click',()=>{state.activeId=b.dataset.dataset;go('explorer');renderExplorer();}));
  }
  function renderSourceList() {
    const term=($('sourceSearch').value||'').toLowerCase();
    const list=state.datasets.filter(d=>`${d.name} ${d.source}`.toLowerCase().includes(term));
    $('sourceList').innerHTML=list.length?list.map(d=>`<button class="${d.id===state.activeId?'selected':''}" data-id="${d.id}"><span>${escapeText(d.name)}</span><span>${niceNumber(d.records.length)}</span></button>`).join(''):'<div class="side-empty">No matching data sources.</div>';
    $('sourceList').querySelectorAll('[data-id]').forEach(b=>b.addEventListener('click',()=>{state.activeId=b.dataset.id;renderExplorer();renderSourceList();}));
  }
  function renderTable(host, rows, columns, emptyMessage='No records to display.') {
    if (!rows.length || !columns.length) { host.innerHTML=`<div class="empty-state"><div class="empty-icon">▦</div><strong>${columns.length?'No matching records':'No columns selected'}</strong><span>${escapeText(emptyMessage)}</span></div>`;return; }
    const head=columns.map(c=>`<th title="${escapeText(c.label)}">${escapeText(c.label)}</th>`).join('');
    const body=rows.slice(0,100).map(r=>`<tr>${columns.map(c=>`<td title="${escapeText(labelValue(r[c.field]))}">${escapeText(labelValue(r[c.field]).slice(0,180))}</td>`).join('')}</tr>`).join('');
    host.innerHTML=`<table class="data-table"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`;
  }
  function renderExplorer() {
    renderSourceList(); const ds=byId(state.activeId);
    if (!ds) { $('explorerSourceTitle').textContent='No source selected';$('explorerSourceMeta').textContent='Your imported categories will appear here.';$('explorerFields').innerHTML='<span class="muted">No fields to display.</span>';$('explorerTable').innerHTML='<div class="empty-state"><div class="empty-icon">▦</div><strong>No preview available</strong><span>Select a data source after importing a file.</span></div>';$('explorerBuildBtn').disabled=true;return; }
    $('explorerSourceTitle').textContent=ds.name;
    $('explorerSourceMeta').textContent=`${niceNumber(ds.records.length)} records · ${ds.fields.length} fields · ${ds.source}`;
    $('explorerFields').innerHTML=ds.fields.slice(0,80).map(f=>`<span class="field-chip" title="${escapeText(f)}">${escapeText(f)}</span>`).join('')+(ds.fields.length>80?`<span class="field-chip">+${ds.fields.length-80} more</span>`:'');
    $('explorerBuildBtn').disabled=false;
    renderExplorerTable();
  }
  function renderExplorerTable() {
    const ds=byId(state.activeId); if(!ds)return;
    const q=($('previewSearch').value||'').toLowerCase();
    const rows=q?ds.records.filter(r=>Object.values(r).some(v=>labelValue(v).toLowerCase().includes(q))):ds.records;
    $('previewMeta').textContent=`Showing ${Math.min(100,rows.length).toLocaleString('en-IN')} of ${rows.length.toLocaleString('en-IN')} matching records.`;
    const columns=ds.fields.slice(0,14).map(f=>({field:f,label:f}));
    renderTable($('explorerTable'),rows,columns,'The selected source contains no records.');
  }
  function syncBuilderSourceOptions() {
    $('builderSource').innerHTML=state.datasets.length?state.datasets.map(d=>`<option value="${d.id}">${escapeText(d.name)} (${niceNumber(d.records.length)})</option>`).join(''):'<option value="">No data sources loaded</option>';
    $('builderSource').disabled=!state.datasets.length;
    $('addFilterBtn').disabled=!state.datasets.length;
  }
  function setBuilderSource(id, reset=true) {
    const ds=byId(id); if(!ds)return;
    state.builderId=id; $('builderSource').value=id;
    if(reset) { state.selected=ds.fields.slice(0,Math.min(10,ds.fields.length)).map(f=>({field:f,label:f}));state.filters=[];state.sortField='';state.sortOrder='asc'; }
    renderBuilder();
  }
  function renderAvailableFields() {
    const ds=byId(state.builderId); const host=$('availableFields');
    if(!ds){host.innerHTML='<div class="side-empty">Choose a data source first.</div>';return;}
    const term=($('fieldSearch').value||'').toLowerCase();
    const fields=ds.fields.filter(f=>f.toLowerCase().includes(term));
    host.innerHTML=fields.map(f=>`<label class="field-option"><input type="checkbox" data-field="${encodeURIComponent(f)}" ${state.selected.some(c=>c.field===f)?'checked':''}><span>${escapeText(f)}</span></label>`).join('')||'<div class="side-empty">No matching fields.</div>';
    host.querySelectorAll('input[data-field]').forEach(ch=>ch.addEventListener('change',()=>{
      const field=decodeURIComponent(ch.dataset.field);
      if(ch.checked){if(!state.selected.some(c=>c.field===field))state.selected.push({field,label:field});}
      else state.selected=state.selected.filter(c=>c.field!==field);
      renderBuilder();
    }));
  }
  function renderSelectedFields() {
    const host=$('selectedFields');$('selectedCount').textContent=state.selected.length;
    if(!state.selected.length){host.innerHTML='<div class="side-empty">No columns selected.</div>';return;}
    host.innerHTML=state.selected.map((c,i)=>`<div class="selected-field-row"><div class="reorder-controls"><button type="button" data-up="${i}" title="Move up">↑</button><button type="button" data-down="${i}" title="Move down">↓</button></div><span class="selected-field-name" title="${escapeText(c.field)}">${escapeText(c.field)}</span><input aria-label="Display heading for ${escapeText(c.field)}" data-label="${i}" value="${escapeText(c.label)}"><button class="remove-field" data-remove="${i}" title="Remove column">×</button></div>`).join('');
    host.querySelectorAll('[data-label]').forEach(input=>input.addEventListener('change',()=>{state.selected[Number(input.dataset.label)].label=input.value.trim()||state.selected[Number(input.dataset.label)].field;renderBuilder();}));
    host.querySelectorAll('[data-up]').forEach(b=>b.addEventListener('click',()=>moveColumn(Number(b.dataset.up),-1)));
    host.querySelectorAll('[data-down]').forEach(b=>b.addEventListener('click',()=>moveColumn(Number(b.dataset.down),1)));
    host.querySelectorAll('[data-remove]').forEach(b=>b.addEventListener('click',()=>{state.selected.splice(Number(b.dataset.remove),1);renderBuilder();}));
  }
  function moveColumn(index,dir){const next=index+dir;if(next<0||next>=state.selected.length)return;const [item]=state.selected.splice(index,1);state.selected.splice(next,0,item);renderBuilder();}
  function renderFilters() {
    const host=$('filterRows'), ds=byId(state.builderId), fields=ds?ds.fields:[];
    $('filterLogic').value=state.filterLogic;
    if(!state.filters.length){host.innerHTML='<div class="side-empty">No filters applied. All records will be included.</div>';return;}
    host.innerHTML=state.filters.map((f,i)=>`<div class="filter-row"><select data-filter-field="${i}" aria-label="Filter field">${fields.map(x=>`<option value="${encodeURIComponent(x)}" ${x===f.field?'selected':''}>${escapeText(x)}</option>`).join('')}</select><select data-filter-op="${i}" aria-label="Filter operator">${Object.entries(opLabels).map(([k,v])=>`<option value="${k}" ${k===f.op?'selected':''}>${v}</option>`).join('')}</select><input data-filter-value="${i}" aria-label="Filter value" placeholder="Value" value="${escapeText(f.value||'')}" ${['blank','notblank'].includes(f.op)?'disabled':''}><button data-filter-remove="${i}" title="Remove condition">×</button></div>`).join('');
    host.querySelectorAll('[data-filter-field]').forEach(x=>x.addEventListener('change',()=>{state.filters[Number(x.dataset.filterField)].field=decodeURIComponent(x.value);updateBuilderPreview();}));
    host.querySelectorAll('[data-filter-op]').forEach(x=>x.addEventListener('change',()=>{state.filters[Number(x.dataset.filterOp)].op=x.value;renderFilters();updateBuilderPreview();}));
    host.querySelectorAll('[data-filter-value]').forEach(x=>x.addEventListener('change',()=>{state.filters[Number(x.dataset.filterValue)].value=x.value;updateBuilderPreview();}));
    host.querySelectorAll('[data-filter-remove]').forEach(x=>x.addEventListener('click',()=>{state.filters.splice(Number(x.dataset.filterRemove),1);renderFilters();updateBuilderPreview();}));
  }
  function compareFilter(actual, op, expected) {
    const a=actual===null||actual===undefined?'':actual; const av=String(a).toLowerCase(); const ev=String(expected??'').toLowerCase();
    const numericA=Number(a), numericE=Number(expected); const numeric=String(a).trim()!==''&&String(expected).trim()!==''&&Number.isFinite(numericA)&&Number.isFinite(numericE);
    switch(op){
      case 'eq':return av===ev;case 'neq':return av!==ev;case 'contains':return av.includes(ev);case 'notcontains':return !av.includes(ev);case 'starts':return av.startsWith(ev);case 'ends':return av.endsWith(ev);
      case 'gt':return numeric?numericA>numericE:av>ev;case 'lt':return numeric?numericA<numericE:av<ev;
      case 'between':{const parts=String(expected).split(',');if(parts.length<2)return false;const lo=Number(parts[0]),hi=Number(parts[1]);return Number.isFinite(numericA)&&Number.isFinite(lo)&&Number.isFinite(hi)&&numericA>=lo&&numericA<=hi;}
      case 'blank':return av.trim()==='';case 'notblank':return av.trim()!=='';case 'in':return String(expected).split(',').map(x=>x.trim().toLowerCase()).includes(av);case 'notin':return !String(expected).split(',').map(x=>x.trim().toLowerCase()).includes(av);default:return true;
    }
  }
  function getFilteredRecords() {
    const ds=byId(state.builderId);if(!ds)return[];
    let rows=ds.records.filter(row=>{
      if(!state.filters.length)return true;
      const result=state.filters.map(f=>compareFilter(row[f.field],f.op,f.value));
      return state.filterLogic==='OR'?result.some(Boolean):result.every(Boolean);
    });
    if(state.sortField){const f=state.sortField;rows=rows.slice().sort((a,b)=>{const av=a[f],bv=b[f];let cmp;if(typeof av==='number'&&typeof bv==='number')cmp=av-bv;else cmp=String(av??'').localeCompare(String(bv??''),undefined,{numeric:true,sensitivity:'base'});return state.sortOrder==='desc'?-cmp:cmp;});}
    return rows;
  }
  function renderSort() {
    const ds=byId(state.builderId);const fields=ds?ds.fields:[];
    $('sortField').innerHTML='<option value="">No sorting</option>'+fields.map(f=>`<option value="${encodeURIComponent(f)}" ${f===state.sortField?'selected':''}>${escapeText(f)}</option>`).join('');
    $('sortOrder').value=state.sortOrder;
  }
  function updateBuilderPreview() {
    const ds=byId(state.builderId), rows=getFilteredRecords();
    $('resultCount').textContent=niceNumber(rows.length);$('summaryColumns').textContent=state.selected.length;$('summaryTotal').textContent=niceNumber(ds?ds.records.length:0);$('summaryFilters').textContent=state.filters.length;
    $('builderPreviewCount').textContent=`${niceNumber(rows.length)} rows`;
    const cols=state.selected;renderTable($('builderTable'),rows,cols,'No records match the current filter conditions.');
    const ready=!!ds&&state.selected.length>0;$('exportXlsxBtn').disabled=!ready;$('downloadCsvBtn').disabled=!ready;$('exportJsonBtn').disabled=!ready;$('downloadJsonBtn').disabled=!ready;$('saveTemplateBtn').disabled=!ready;
  }
  function renderBuilder() {
    const ds=byId(state.builderId);syncBuilderSourceOptions();
    if(!ds){$('builderSourceSummary').textContent='Import a file to begin.';renderAvailableFields();renderSelectedFields();renderFilters();renderSort();updateBuilderPreview();return;}
    $('builderSource').value=ds.id;$('builderSourceSummary').textContent=`${niceNumber(ds.records.length)} records · ${ds.fields.length} available fields · from ${ds.source}`;
    renderAvailableFields();renderSelectedFields();renderFilters();renderSort();updateBuilderPreview();
  }

  function exportRows() {
    const ds=byId(state.builderId);const rows=getFilteredRecords();
    // Avoid duplicate Excel headings while retaining the user's custom names.
    const used=new Map();
    const cols=state.selected.map(c=>{let label=(c.label||c.field).trim()||c.field;const count=(used.get(label)||0)+1;used.set(label,count);if(count>1)label+=` (${count})`;return{...c,exportLabel:label};});
    const out=rows.map(r=>{const obj={};cols.forEach(c=>obj[c.exportLabel]=r[c.field]??'');return obj;});
    return {ds,rows,out,cols};
  }
  function recordExport(type,filename,count,source) {
    state.exports.unshift({type,filename,count,source,at:new Date().toISOString()});state.exports=state.exports.slice(0,100);saveLocal('tdes_exports',state.exports);renderStats();renderHistory();
  }
  function downloadCsv() {
    const {ds,rows,out,cols}=exportRows();if(!ds||!cols.length)return;
    const headers=cols.map(c=>c.exportLabel);
    const esc=v=>{let s=labelValue(v);if(typeof v==='string'&&/^[=+\-@]/.test(s.trim()))s="'"+s;return /[\",\r\n]/.test(s)?`\"${s.replace(/\"/g,'\"\"')}\"`:s;};
    const csv='\uFEFF'+[headers.map(esc).join(','),...out.map(r=>headers.map(h=>esc(r[h])).join(','))].join('\r\n');
    downloadBlob(csv,'text/csv;charset=utf-8',makeFilename(ds.name,'csv'));
    recordExport('CSV',makeFilename(ds.name,'csv'),rows.length,ds.name);showToast('CSV export generated in your browser.');
  }
  function downloadJson() {
    const {ds,rows,out,cols}=exportRows();if(!ds||!cols.length)return;
    const payload={
      application:'Tally Data Extraction Studio',
      formatVersion:'1.2',
      source:ds.source,
      dataSource:ds.name,
      recordCount:rows.length,
      exportedAt:new Date().toISOString(),
      filters:state.filters.map(f=>({field:f.field,operator:opLabels[f.op],value:f.value})),
      filterLogic:state.filterLogic,
      sort:state.sortField?{field:state.sortField,order:state.sortOrder}:null,
      records:out
    };
    const filename=makeFilename(ds.name,'json');
    downloadBlob(JSON.stringify(payload,null,2),'application/json;charset=utf-8',filename);
    recordExport('JSON',filename,rows.length,ds.name);showToast('JSON export generated in your browser.');
  }
  function downloadXlsx() {
    const {ds,rows,out,cols}=exportRows();if(!ds||!cols.length)return;
    if(rows.length>1048575){showToast('Excel supports a maximum of 1,048,575 data rows per worksheet. Export this result as CSV instead.');return;}
    const filename=makeFilename(ds.name,'xlsx');const headers=cols.map(c=>c.exportLabel);
    const info=[['Source file',ds.source],['Data source',ds.name],['Records exported',rows.length],['Columns',headers.join(', ')],['Filter logic',state.filterLogic],['Filters',state.filters.map(f=>`${f.field} ${opLabels[f.op]} ${f.value||''}`).join(' ; ')||'None'],['Sort',state.sortField?`${state.sortField} (${state.sortOrder})`:'None'],['Generated at',new Date().toLocaleString() ],['Processing','Performed locally in the browser']];
    window.OfficeIO.exportXlsx({headers,rows:out,info,filename});recordExport('Excel',filename,rows.length,ds.name);showToast('Excel workbook generated in your browser.');
  }
  function downloadBlob(content,type,filename) { const blob=new Blob([content],{type});const url=URL.createObjectURL(blob);const a=document.createElement('a');a.href=url;a.download=filename;document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1200); }
  function makeFilename(name,ext){const safe=String(name||'Tally_Extract').normalize('NFKD').replace(/[^a-zA-Z0-9-_]+/g,'_').replace(/^_+|_+$/g,'').slice(0,70)||'Tally_Extract';return `${safe}_${new Date().toISOString().slice(0,10)}.${ext}`;}
  function saveTemplate() {
    const ds=byId(state.builderId);if(!ds||!state.selected.length)return;
    const name=prompt('Name this extraction template:',`${ds.name} report`);if(!name)return;
    const template={id:makeId(),name:name.trim(),sourceName:ds.name,sourceKey:ds.key,source:ds.source,selected:state.selected,filters:state.filters,filterLogic:state.filterLogic,sortField:state.sortField,sortOrder:state.sortOrder,savedAt:new Date().toISOString()};
    state.templates.unshift(template);saveLocal('tdes_templates',state.templates);renderTemplates();showToast('Template saved in this browser.');
  }
  function renderTemplates() {
    const host=$('templateList');if(!state.templates.length){host.className='empty-state';host.innerHTML='<div class="empty-icon">▤</div><strong>No saved templates</strong><span>Build a report and save its configuration to see it here.</span>';return;}
    host.className='card-list';host.innerHTML=state.templates.map(t=>`<article class="template-card"><h3>${escapeText(t.name)}</h3><p>${escapeText(t.sourceName)} · ${t.selected.length} columns · ${t.filters.length} filters</p><div class="card-actions"><button class="btn btn-primary btn-small" data-use-template="${t.id}">Use template</button><button class="btn btn-outline btn-small" data-delete-template="${t.id}">Delete</button></div></article>`).join('');
    host.querySelectorAll('[data-use-template]').forEach(b=>b.addEventListener('click',()=>useTemplate(b.dataset.useTemplate)));
    host.querySelectorAll('[data-delete-template]').forEach(b=>b.addEventListener('click',()=>{state.templates=state.templates.filter(t=>t.id!==b.dataset.deleteTemplate);saveLocal('tdes_templates',state.templates);renderTemplates();}));
  }
  function useTemplate(id) {
    const t=state.templates.find(x=>x.id===id);if(!t)return;
    const ds=state.datasets.find(d=>d.key===t.sourceKey)||state.datasets.find(d=>d.name===t.sourceName);
    if(!ds){showToast('Import a matching data source before using this template.');go('dashboard');return;}
    setBuilderSource(ds.id,false);state.selected=t.selected.filter(c=>ds.fields.includes(c.field));state.filters=t.filters.filter(f=>ds.fields.includes(f.field));state.filterLogic=t.filterLogic||'AND';state.sortField=ds.fields.includes(t.sortField)?t.sortField:'';state.sortOrder=t.sortOrder||'asc';renderBuilder();go('builder');
  }
  function renderHistory() {
    const host=$('historyList');if(!state.exports.length){host.innerHTML='<div class="empty-state"><div class="empty-icon">◷</div><strong>No exports yet</strong><span>Your generated Excel and CSV files will be listed here.</span></div>';return;}
    host.innerHTML='<div class="history-row" style="background:#f8f9fc"><strong>FILE</strong><strong>DATA SOURCE</strong><strong>RECORDS</strong><strong>EXPORTED</strong></div>'+state.exports.map(x=>`<div class="history-row"><strong>${escapeText(x.filename)} <span class="tag tag-green">${escapeText(x.type)}</span></strong><span>${escapeText(x.source)}</span><span>${niceNumber(x.count)}</span><span>${new Date(x.at).toLocaleString()}</span></div>`).join('');
  }
  const titles={dashboard:'Dashboard',explorer:'Data Explorer',builder:'Custom Extractor',templates:'Saved Templates',history:'Export History'};
  function go(name) {
    document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active',v.id===`view-${name}`));
    document.querySelectorAll('.nav-item[data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===name));
    $('pageTitle').textContent=titles[name]||'Workspace';$('sidebar').classList.remove('open');
    if(name==='explorer')renderExplorer();if(name==='builder')renderBuilder();if(name==='templates')renderTemplates();if(name==='history')renderHistory();
  }
  function renderAll(){renderStats();renderDashboardSources();renderExplorer();syncBuilderSourceOptions();renderBuilder();renderTemplates();renderHistory();}

  $('fileInput').addEventListener('change',e=>{importFiles(Array.from(e.target.files||[]));e.target.value='';});
  $('startImportBtn').addEventListener('click',()=>{go('dashboard');$('fileInput').click();});
  $('dropZone').addEventListener('dragover',e=>{e.preventDefault();$('dropZone').classList.add('dragover');});
  $('dropZone').addEventListener('dragleave',()=>$('dropZone').classList.remove('dragover'));
  $('dropZone').addEventListener('drop',e=>{e.preventDefault();$('dropZone').classList.remove('dragover');importFiles(Array.from(e.dataTransfer.files||[]));});
  document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.view)));
  document.querySelectorAll('[data-go]').forEach(b=>b.addEventListener('click',()=>go(b.dataset.go)));
  $('sourceSearch').addEventListener('input',renderSourceList);$('previewSearch').addEventListener('input',renderExplorerTable);
  $('explorerBuildBtn').addEventListener('click',()=>{const id=state.activeId;setBuilderSource(id);go('builder');});
  $('builderSource').addEventListener('change',e=>setBuilderSource(e.target.value));
  $('fieldSearch').addEventListener('input',renderAvailableFields);
  $('selectAllFields').addEventListener('click',()=>{const ds=byId(state.builderId);if(ds){state.selected=ds.fields.map(f=>({field:f,label:f}));renderBuilder();}});
  $('clearFields').addEventListener('click',()=>{state.selected=[];renderBuilder();});
  $('filterLogic').addEventListener('change',e=>{state.filterLogic=e.target.value;updateBuilderPreview();});
  $('addFilterBtn').addEventListener('click',()=>{const ds=byId(state.builderId);if(!ds||!ds.fields.length)return;state.filters.push({field:ds.fields[0],op:'contains',value:''});renderFilters();updateBuilderPreview();});
  $('sortField').addEventListener('change',e=>{state.sortField=decodeURIComponent(e.target.value);updateBuilderPreview();});
  $('sortOrder').addEventListener('change',e=>{state.sortOrder=e.target.value;updateBuilderPreview();});
  $('exportXlsxBtn').addEventListener('click',downloadXlsx);$('downloadCsvBtn').addEventListener('click',downloadCsv);$('exportJsonBtn').addEventListener('click',downloadJson);$('downloadJsonBtn').addEventListener('click',downloadJson);$('saveTemplateBtn').addEventListener('click',saveTemplate);
  $('clearHistoryBtn').addEventListener('click',()=>{if(confirm('Clear the export history saved in this browser?')){state.exports=[];saveLocal('tdes_exports',[]);renderHistory();renderStats();}});
  $('pickBackupFolderBtn').addEventListener('click',()=>pickBackup('folder'));$('pickBackupArchiveBtn').addEventListener('click',()=>pickBackup('archive'));$('scanBackupBtn').addEventListener('click',scanBackup);$('prepareBackupBtn').addEventListener('click',prepareBackup);$('launchTallyBtn').addEventListener('click',launchTally);
  $('connectorCheckBtn').addEventListener('click',checkTallyConnector);
  $('tallyImportBtn').addEventListener('click',importFromTally);
  $('connectorToken').addEventListener('input',()=>{state.connectorReady=false;state.connectorToken='';$('tallyImportBtn').disabled=true;setConnectorStatus('Pairing code changed. Test the connection again.');});
  $('tallyPort').addEventListener('change',()=>{state.connectorReady=false;state.connectorToken='';$('tallyImportBtn').disabled=true;setConnectorStatus('Tally port changed. Test the connection again.');});
  $('mobileMenu').addEventListener('click',()=>$('sidebar').classList.toggle('open'));
  renderAll();
})();
