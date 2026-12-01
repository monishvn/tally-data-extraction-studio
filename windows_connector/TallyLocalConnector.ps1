# Tally Data Extraction Studio - Windows Local Connector v1.2
# Local-only backup scanner/copy helper + read-only Tally XML bridge.
# It NEVER decodes, edits, repairs, rewrites, or deletes Tally data files.

$ErrorActionPreference = 'Stop'
$BridgePort = 8765
$DefaultOrigin = 'https://tally-data-extraction-studio.onrender.com'
$AllowedOrigins = @($DefaultOrigin, 'http://127.0.0.1:8000', 'http://localhost:8000')
if ($env:TDE_ALLOWED_ORIGIN) { $AllowedOrigins += $env:TDE_ALLOWED_ORIGIN.TrimEnd('/') }

function New-PairingCode {
    $data = New-Object byte[] 24
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    try { $rng.GetBytes($data) } finally { $rng.Dispose() }
    return [Convert]::ToBase64String($data).TrimEnd('=').Replace('+','-').Replace('/','_')
}
function Send-HttpResponse {
    param($Client, [int]$StatusCode, [string]$ContentType, [string]$Body, [string]$Origin, [bool]$AllowPrivateNetwork=$false)
    $reason = switch ($StatusCode) { 200 {'OK'} 204 {'No Content'} 400 {'Bad Request'} 403 {'Forbidden'} 404 {'Not Found'} 405 {'Method Not Allowed'} 409 {'Conflict'} 413 {'Payload Too Large'} 500 {'Internal Server Error'} 502 {'Bad Gateway'} default {'Response'} }
    $bytes = [System.Text.Encoding]::UTF8.GetBytes([string]$Body)
    $header = "HTTP/1.1 $StatusCode $reason`r`nContent-Type: $ContentType`r`nContent-Length: $($bytes.Length)`r`nConnection: close`r`nCache-Control: no-store`r`nX-Content-Type-Options: nosniff`r`n"
    if ($Origin -and $AllowedOrigins -contains $Origin.TrimEnd('/')) {
        $header += "Access-Control-Allow-Origin: $($Origin.TrimEnd('/'))`r`nAccess-Control-Allow-Methods: GET, POST, OPTIONS`r`nAccess-Control-Allow-Headers: Content-Type, X-TDE-Token`r`nAccess-Control-Max-Age: 600`r`nVary: Origin`r`n"
        if ($AllowPrivateNetwork) { $header += "Access-Control-Allow-Private-Network: true`r`n" }
    }
    $header += "`r`n"
    $headBytes = [System.Text.Encoding]::ASCII.GetBytes($header)
    $stream = $Client.GetStream()
    $stream.Write($headBytes, 0, $headBytes.Length)
    if ($bytes.Length -gt 0) { $stream.Write($bytes, 0, $bytes.Length) }
    $stream.Flush()
}
function Read-HttpRequest {
    param($Stream)
    $headerBytes = New-Object System.Collections.Generic.List[byte]
    $found = $false
    while ($headerBytes.Count -lt 65536) {
        $b = $Stream.ReadByte(); if ($b -lt 0) { break }
        $headerBytes.Add([byte]$b); $n = $headerBytes.Count
        if ($n -ge 4 -and $headerBytes[$n-4] -eq 13 -and $headerBytes[$n-3] -eq 10 -and $headerBytes[$n-2] -eq 13 -and $headerBytes[$n-1] -eq 10) { $found = $true; break }
    }
    if (-not $found) { throw 'Invalid or incomplete HTTP headers.' }
    $headerText = [System.Text.Encoding]::ASCII.GetString($headerBytes.ToArray())
    $lines = $headerText -split "`r`n"; $requestLine = $lines[0] -split ' '
    if ($requestLine.Count -lt 2) { throw 'Invalid HTTP request line.' }
    $headers = @{}
    foreach ($line in ($lines | Select-Object -Skip 1)) { if ($line -match '^([^:]+):\s*(.*)$') { $headers[$matches[1].ToLowerInvariant()] = $matches[2].Trim() } }
    $length = 0; if ($headers.ContainsKey('content-length')) { $length = [int]$headers['content-length'] }
    if ($length -lt 0 -or $length -gt 131072) { throw 'Request body too large.' }
    $bodyBytes = New-Object byte[] $length; $offset = 0
    while ($offset -lt $length) { $read = $Stream.Read($bodyBytes, $offset, $length - $offset); if ($read -le 0) { throw 'Incomplete HTTP request body.' }; $offset += $read }
    return @{ Method=$requestLine[0].ToUpperInvariant(); Path=($requestLine[1] -split '\?')[0]; Headers=$headers; Body=[System.Text.Encoding]::UTF8.GetString($bodyBytes) }
}
function Get-RequestJson { param([string]$Body) if (-not $Body) { return [pscustomobject]@{} }; try { return ($Body | ConvertFrom-Json) } catch { throw 'Request body is not valid JSON.' } }
function Json-Response { param($Client,$Object,[string]$Origin,[int]$Status=200,[bool]$Private=$false); $json=$Object | ConvertTo-Json -Depth 8 -Compress; Send-HttpResponse -Client $Client -StatusCode $Status -ContentType 'application/json; charset=utf-8' -Body $json -Origin $Origin -AllowPrivateNetwork $Private }

function Invoke-TallyXml {
    param([int]$Port, [string]$Xml)
    Add-Type -AssemblyName System.Net.Http
    $handler = [System.Net.Http.HttpClientHandler]::new(); $handler.UseProxy = $false
    $client = [System.Net.Http.HttpClient]::new($handler); $client.Timeout = [TimeSpan]::FromSeconds(300)
    try {
        $content = [System.Net.Http.StringContent]::new($Xml, [System.Text.Encoding]::UTF8, 'text/xml')
        $response = $client.PostAsync("http://127.0.0.1:$Port/", $content).GetAwaiter().GetResult()
        $text = $response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        if (-not $response.IsSuccessStatusCode) { throw "Tally HTTP endpoint returned status $([int]$response.StatusCode)." }
        if (-not $text) { throw 'Tally returned an empty response.' }
        if ($text -match '(?is)<LINEERROR[^>]*>\s*(.*?)\s*</LINEERROR>') { throw ([System.Net.WebUtility]::HtmlDecode($matches[1])) }
        if ($text -match '(?is)<STATUS>\s*0\s*</STATUS>') { throw 'Tally reported that the XML export request failed. Check the loaded company and report configuration.' }
        return $text
    } finally { $client.Dispose(); $handler.Dispose() }
}
function Get-TallyPort { param($Value); $port=9000; if ($null -ne $Value -and "$Value" -ne '') { if (-not [int]::TryParse("$Value",[ref]$port) -or $port -lt 1 -or $port -gt 65535) { throw 'Tally HTTP port must be between 1 and 65535.' } }; return $port }
function Build-CollectionXml {
    param([string]$Name,[string]$ObjectType,[string[]]$Methods)
    $methodXml=($Methods | ForEach-Object { "<NATIVEMETHOD>$_</NATIVEMETHOD>" }) -join "`n"
    return @"
<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>EXPORT</TALLYREQUEST><TYPE>COLLECTION</TYPE><ID>$Name</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>`$`$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES><TDL><TDLMESSAGE><COLLECTION NAME="$Name" ISINITIALIZE="Yes"><TYPE>$ObjectType</TYPE>$methodXml</COLLECTION></TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>
"@
}
function Build-ReportXml { param([string]$ReportName,[string]$FromDate,[string]$ToDate,[bool]$Explode=$false)
    $extra=''; if($FromDate){$extra+="<SVFROMDATE TYPE=`"Date`">$FromDate</SVFROMDATE>"}; if($ToDate){$extra+="<SVTODATE TYPE=`"Date`">$ToDate</SVTODATE>"}; if($Explode){$extra+='<EXPLODEFLAG>Yes</EXPLODEFLAG>'}
    return @"
<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>EXPORT</TALLYREQUEST><TYPE>DATA</TYPE><ID>$ReportName</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>`$`$SysName:XML</SVEXPORTFORMAT>$extra</STATICVARIABLES></DESC></BODY></ENVELOPE>
"@
}
function Get-ExportRequest {
    param($Payload)
    $type=[string]$Payload.type; $from=[string]$Payload.fromDate; $to=[string]$Payload.toDate
    if (($from -and $from -notmatch '^\d{1,2}-[A-Za-z]{3}-\d{4}$') -or ($to -and $to -notmatch '^\d{1,2}-[A-Za-z]{3}-\d{4}$')) { throw 'Dates must use d-MMM-yyyy format.' }
    switch ($type) {
      'allMasters' { return Build-ReportXml 'All Masters' '' '' }
      'ledgers' { return Build-CollectionXml 'TDEStudioLedgers' 'Ledger' @('Name','Parent','OpeningBalance','ClosingBalance','LedgerPhone','LedgerMobile','Email','Address','PartyGSTIN','GSTRegistrationType','StateName','CountryName','Pincode','PANNumber') }
      'groups' { return Build-CollectionXml 'TDEStudioGroups' 'Group' @('Name','Parent','PrimaryGroup','IsRevenue','IsDeemedPositive','SortPosition') }
      'stockItems' { return Build-CollectionXml 'TDEStudioStockItems' 'StockItem' @('Name','Parent','BaseUnits','OpeningBalance','ClosingBalance','OpeningValue','ClosingValue','OpeningRate','ClosingRate','GSTApplicable','HSNCode','GSTTaxRate') }
      'stockGroups' { return Build-CollectionXml 'TDEStudioStockGroups' 'Stock Group' @('Name','Parent','IsAddable','SortPosition') }
      'stockCategories' { return Build-CollectionXml 'TDEStudioStockCategories' 'Stock Category' @('Name','Parent') }
      'units' { return Build-CollectionXml 'TDEStudioUnits' 'Unit' @('Name','FormalName','NumberOfDecimalPlaces','IsSimpleUnit') }
      'godowns' { return Build-CollectionXml 'TDEStudioGodowns' 'Godown' @('Name','Parent') }
      'costCentres' { return Build-CollectionXml 'TDEStudioCostCentres' 'Cost Centre' @('Name','Category','Parent') }
      'voucherTypes' { return Build-CollectionXml 'TDEStudioVoucherTypes' 'Voucher Type' @('Name','Parent','NumberingMethod','IsOptional','IsActive') }
      'dayBook' { if(-not $from -or -not $to){throw 'Select both From and To dates for Day Book.'}; return Build-ReportXml 'Day Book' $from $to }
      'salesRegister' { if(-not $from -or -not $to){throw 'Select both From and To dates for Sales Register.'}; return Build-ReportXml 'Sales Register' $from $to }
      'purchaseRegister' { if(-not $from -or -not $to){throw 'Select both From and To dates for Purchase Register.'}; return Build-ReportXml 'Purchase Register' $from $to }
      'receiptRegister' { if(-not $from -or -not $to){throw 'Select both From and To dates for Receipt Register.'}; return Build-ReportXml 'Receipt Register' $from $to }
      'paymentRegister' { if(-not $from -or -not $to){throw 'Select both From and To dates for Payment Register.'}; return Build-ReportXml 'Payment Register' $from $to }
      'journalRegister' { if(-not $from -or -not $to){throw 'Select both From and To dates for Journal Register.'}; return Build-ReportXml 'Journal Register' $from $to }
      'trialBalance' { return Build-ReportXml 'Trial Balance' $from $to $true }
      default { throw 'Unsupported data type.' }
    }
}

function Pick-BackupPath {
    param([string]$Kind)
    Add-Type -AssemblyName System.Windows.Forms
    if ($Kind -eq 'folder') {
        $dialog=New-Object System.Windows.Forms.FolderBrowserDialog
        $dialog.Description='Select the Tally data folder (the parent of company folders such as 10000) or a single numbered company folder.'
        $dialog.ShowNewFolderButton=$false
        $result=$dialog.ShowDialog()
        if ($result -ne [System.Windows.Forms.DialogResult]::OK -or -not $dialog.SelectedPath) { return $null }
        return @{kind='folder';path=[System.IO.Path]::GetFullPath($dialog.SelectedPath);name=[System.IO.Path]::GetFileName($dialog.SelectedPath.TrimEnd('\'))}
    }
    $dialog=New-Object System.Windows.Forms.OpenFileDialog
    $dialog.Title='Select a native Tally backup archive'
    $dialog.Filter='Tally backup files (*.001;*.900;*.tbk;*.tbdk;*.tsbk)|*.001;*.900;*.tbk;*.tbdk;*.tsbk|All files (*.*)|*.*'
    $dialog.Multiselect=$false
    $result=$dialog.ShowDialog()
    if ($result -ne [System.Windows.Forms.DialogResult]::OK -or -not $dialog.FileName) { return $null }
    return @{kind='archive';path=[System.IO.Path]::GetFullPath($dialog.FileName);name=[System.IO.Path]::GetFileName($dialog.FileName)}
}
function Get-RecognisedFiles {
    param([string]$Folder)
    $files=@(Get-ChildItem -LiteralPath $Folder -File -Force -ErrorAction SilentlyContinue)
    $matched=@($files | Where-Object { $_.Extension.ToLowerInvariant() -in @('.900','.1800','.tsf') })
    return @{all=$files;matched=$matched}
}
function Scan-BackupPath {
    param([string]$Path,[string]$Kind)
    if (-not $Path) { throw 'No backup path was selected.' }
    if ($Kind -eq 'folder') {
        if (-not (Test-Path -LiteralPath $Path -PathType Container)) { throw 'The selected backup folder no longer exists.' }
        $full=(Get-Item -LiteralPath $Path).FullName
        $leaf=Split-Path -Leaf $full
        $companyFolders=New-Object System.Collections.Generic.List[object]
        $direct=Get-RecognisedFiles $full
        $isSingle=($leaf -match '^\d{4,9}$' -and $direct.matched.Count -gt 0)
        if ($isSingle) { $companyFolders.Add(@{name=$leaf;path=$full;relevantFiles=$direct.matched.Count;fileCount=$direct.all.Count;fileTypes=@($direct.matched | ForEach-Object {$_.Extension.ToUpperInvariant()} | Sort-Object -Unique)}) }
        else {
            foreach ($d in (Get-ChildItem -LiteralPath $full -Directory -Force -ErrorAction SilentlyContinue | Where-Object {$_.Name -match '^\d{4,9}$'})) {
                $info=Get-RecognisedFiles $d.FullName
                if ($info.matched.Count -gt 0) { $companyFolders.Add(@{name=$d.Name;path=$d.FullName;relevantFiles=$info.matched.Count;fileCount=$info.all.Count;fileTypes=@($info.matched | ForEach-Object {$_.Extension.ToUpperInvariant()} | Sort-Object -Unique)}) }
            }
        }
        $types=New-Object System.Collections.Generic.HashSet[string]
        foreach ($x in $direct.matched) { [void]$types.Add($x.Extension.ToUpperInvariant()) }
        foreach ($c in $companyFolders) { foreach ($t in $c.fileTypes) { [void]$types.Add($t) } }
        $sumFiles=$direct.matched.Count; foreach ($c in $companyFolders) { if (-not $isSingle) { $sumFiles += $c.relevantFiles } }
        $warning=''
        if ($companyFolders.Count -eq 0 -and $direct.matched.Count -eq 0) { $warning='No .900, .1800 or .TSF files were detected at this level or in immediate numbered company folders. Select the correct Tally data folder, not an unrelated parent folder.' }
        elseif ($companyFolders.Count -eq 0 -and $direct.matched.Count -gt 0) { $warning='Tally data files were found directly in this folder, but the folder name is not a numeric company ID. Confirm this is the complete company data folder.' }
        $stats=@("Company folder(s): $($companyFolders.Count)","Recognised Tally files: $sumFiles","Top-level files: $($direct.all.Count)")
        return @{ok=$true;kind='folder';path=$full;isSingleCompanyFolder=$isSingle;companyFolders=@($companyFolders);fileTypes=@($types | Sort-Object);stats=$stats;summary='Folder scan completed. Only names, extensions and file counts were inspected.';warning=$warning;note='The scanner does not read the binary contents. The selected source will be copied before TallyPrime opens it.'}
    }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw 'The selected backup archive no longer exists.' }
    $f=Get-Item -LiteralPath $Path
    $ext=$f.Extension.ToLowerInvariant()
    $supportedExt=@('.001','.900','.tbk','.tbdk','.tsbk')
    $looksNative=($supportedExt -contains $ext -or $f.Name -match '^(TBK|TDBK|TABK|ABK)')
    $segments=@($f.FullName)
    if ($ext -match '^\.\d{3}$') {
      $prefix=[System.IO.Path]::GetFileNameWithoutExtension($f.Name)+'.'
      $siblings=Get-ChildItem -LiteralPath (Split-Path -Parent $f.FullName) -File -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -match ('^'+[regex]::Escape($prefix)+'\d{3}$') }
      if ($siblings) { $segments=@($siblings | Sort-Object Name | ForEach-Object {$_.FullName}) }
    }
    $warning=''
    if (-not $looksNative) { $warning='This file extension is not a recognised native Tally backup pattern. It will be copied, but restore compatibility must be confirmed in TallyPrime.' }
    return @{ok=$true;kind='archive';path=$f.FullName;name=$f.Name;fileSize=$f.Length;segmentPaths=$segments;segmentCount=$segments.Count;extension=$ext.ToUpperInvariant();looksLikeNativeTallyBackup=$looksNative;stats=@("File: $($f.Name)","Size: $([math]::Round($f.Length/1MB,2)) MB","Extension: $($ext.ToUpperInvariant())","Backup segment files: $($segments.Count)");fileTypes=@($ext.ToUpperInvariant());summary='Archive file identified. File contents were not decoded.';warning=$warning;note='TallyPrime must perform the native restore into a separate working data location.'}
}
function Invoke-Robocopy {
    param([string]$Source,[string]$Destination)
    New-Item -ItemType Directory -Force -Path $Destination | Out-Null
    $robocopy=Join-Path $env:SystemRoot 'System32\robocopy.exe'
    if (-not (Test-Path $robocopy)) { throw 'Windows Robocopy was not found. Cannot safely copy the backup folder.' }
    & $robocopy $Source $Destination /E /COPY:DAT /DCOPY:DAT /R:1 /W:1 /XJ /NFL /NDL /NP /NJH /NJS | Out-Null
    $code=$LASTEXITCODE
    if ($code -ge 8) { throw "Working copy failed. Robocopy returned error code $code. The original source was not modified." }
}
function Prepare-WorkingCopy {
    param([string]$Path,[string]$Kind)
    $base=Join-Path $env:LOCALAPPDATA 'TallyDataExtractionStudio\WorkingBackups'
    New-Item -ItemType Directory -Force -Path $base | Out-Null
    $stamp=(Get-Date).ToString('yyyyMMdd_HHmmss')+'_'+[guid]::NewGuid().ToString('N').Substring(0,6)
    $root=Join-Path $base $stamp
    New-Item -ItemType Directory -Force -Path $root | Out-Null
    if ($Kind -eq 'folder') {
        if (-not (Test-Path -LiteralPath $Path -PathType Container)) { throw 'Selected folder was not found.' }
        $leaf=Split-Path -Leaf $Path.TrimEnd('\')
        $scan=Scan-BackupPath $Path 'folder'
        if ($scan.isSingleCompanyFolder) { $destData=Join-Path $root $leaf; Invoke-Robocopy -Source $Path -Destination $destData; $workingData=$root }
        else { $destData=$root; Invoke-Robocopy -Source $Path -Destination $destData; $workingData=$destData }
        return @{ok=$true;kind='folder';workingRoot=$root;workingDataPath=$workingData;sourcePath=$Path;message='A separate working copy was created. Use its data path in TallyPrime.'}
    }
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw 'Selected archive was not found.' }
    $archiveFolder=Join-Path $root 'BackupArchive'; New-Item -ItemType Directory -Force -Path $archiveFolder | Out-Null
    $selected=Get-Item -LiteralPath $Path
    $filesToCopy=@($selected)
    if ($selected.Extension -match '^\.\d{3}$') {
      $prefix=[System.IO.Path]::GetFileNameWithoutExtension($selected.Name)+'.'
      $siblings=Get-ChildItem -LiteralPath $selected.DirectoryName -File -Force -ErrorAction SilentlyContinue | Where-Object { $_.Name -match ('^'+[regex]::Escape($prefix)+'\d{3}$') }
      if ($siblings) { $filesToCopy=@($siblings | Sort-Object Name) }
    }
    foreach($part in $filesToCopy){Copy-Item -LiteralPath $part.FullName -Destination (Join-Path $archiveFolder $part.Name) -Force}
    $destFile=Join-Path $archiveFolder ([IO.Path]::GetFileName($Path))
    $restoreData=Join-Path $root 'RestoredData'; New-Item -ItemType Directory -Force -Path $restoreData | Out-Null
    return @{ok=$true;kind='archive';workingRoot=$root;archiveFolderPath=$archiveFolder;archivePath=$destFile;archiveSegmentCount=$filesToCopy.Count;restoreDataPath=$restoreData;sourcePath=$Path;message='A separate archive copy was created. Restore it in TallyPrime to the destination shown.'}
}
function Find-TallyExecutable {
    try { $p=Get-Process -Name 'tally' -ErrorAction SilentlyContinue | Select-Object -First 1; if($p -and $p.Path -and (Test-Path $p.Path)){return $p.Path} } catch {}
    $candidates=@(
      "$env:ProgramFiles\TallyPrime\tally.exe",
      "${env:ProgramFiles(x86)}\TallyPrime\tally.exe",
      'C:\TallyPrime\tally.exe',
      'C:\Tally\tally.exe'
    )
    foreach($key in @('HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*','HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*')){
      try { foreach($entry in (Get-ItemProperty $key -ErrorAction SilentlyContinue | Where-Object {$_.DisplayName -match 'TallyPrime'})) { if($entry.InstallLocation){$candidates+= (Join-Path $entry.InstallLocation 'tally.exe')}; if($entry.DisplayIcon){$icon=$entry.DisplayIcon -replace ',\d+$','' -replace '^"|"$','';if($icon){$candidates+=$icon}} } } catch {}
    }
    foreach($c in ($candidates | Select-Object -Unique)){if($c -and (Test-Path -LiteralPath $c -PathType Leaf)){return $c}}
    return $null
}
function Get-ReportXmlCompanyList {
    return '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>EXPORT</TALLYREQUEST><TYPE>COLLECTION</TYPE><ID>List of Ledgers</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES></DESC></BODY></ENVELOPE>'
}

function Handle-Request {
    param($Client)
    $stream=$Client.GetStream(); $stream.ReadTimeout=30000; $req=Read-HttpRequest $stream
    $origin=''; if($req.Headers.ContainsKey('origin')){$origin=$req.Headers['origin']}
    if($origin -and ($AllowedOrigins -notcontains $origin.TrimEnd('/'))){Json-Response $Client @{ok=$false;error='This website origin is not allowed by the local connector.'} $origin 403;return}
    if($req.Method -eq 'OPTIONS'){
      $private=($req.Headers.ContainsKey('access-control-request-private-network') -and $req.Headers['access-control-request-private-network'] -eq 'true')
      Send-HttpResponse -Client $Client -StatusCode 204 -ContentType 'text/plain; charset=utf-8' -Body '' -Origin $origin -AllowPrivateNetwork $private;return
    }
    if($req.Method -eq 'GET' -and $req.Path -eq '/health'){Json-Response $Client @{ok=$true;service='Tally Data Extraction Studio Local Backup Assistant';version='1.2'} $origin;return}
    if($req.Method -ne 'POST'){Json-Response $Client @{ok=$false;error='Method not allowed.'} $origin 405;return}
    $provided='';if($req.Headers.ContainsKey('x-tde-token')){$provided=$req.Headers['x-tde-token']}
    if(-not $provided -or $provided -cne $script:PairingCode){Json-Response $Client @{ok=$false;error='Pairing code is incorrect. Copy the current code from the connector window.'} $origin 403;return}
    try {
      $payload=Get-RequestJson $req.Body
      switch($req.Path){
        '/api/backup/pick' {
          $kind=[string]$payload.kind;if($kind -notin @('folder','archive')){throw 'Choose folder or archive.'}
          $picked=Pick-BackupPath $kind
          if($null -eq $picked){Json-Response $Client @{ok=$true;cancelled=$true} $origin;return}
          Json-Response $Client (@{ok=$true}+$picked) $origin;return
        }
        '/api/backup/scan' { $result=Scan-BackupPath -Path ([string]$payload.path) -Kind ([string]$payload.kind); Json-Response $Client $result $origin;return }
        '/api/backup/prepare' { $result=Prepare-WorkingCopy -Path ([string]$payload.path) -Kind ([string]$payload.kind); Json-Response $Client $result $origin;return }
        '/api/launch-tally' {
          $exe=Find-TallyExecutable
          if(-not $exe){throw 'TallyPrime executable was not found automatically. Start TallyPrime manually, then continue.'}
          Start-Process -FilePath $exe | Out-Null
          Json-Response $Client @{ok=$true;path=$exe;message="TallyPrime was opened from $exe. Follow the backup instructions shown in the browser."} $origin;return
        }
        '/api/check' {
          $port=Get-TallyPort $payload.tallyPort
          $result=Invoke-TallyXml -Port $port -Xml (Get-ReportXmlCompanyList)
          $count=[regex]::Matches($result,'<LEDGER(?:\s|>)',[System.Text.RegularExpressions.RegexOptions]::IgnoreCase).Count
          Json-Response $Client @{ok=$true;tallyPort=$port;ledgerCount=$count;message='Tally XML export succeeded. The currently loaded company will be used.'} $origin;return
        }
        '/api/export' {
          $port=Get-TallyPort $payload.tallyPort
          $xml=Get-ExportRequest $payload
          $response=Invoke-TallyXml -Port $port -Xml $xml
          Send-HttpResponse -Client $Client -StatusCode 200 -ContentType 'application/xml; charset=utf-8' -Body $response -Origin $origin;return
        }
        default {Json-Response $Client @{ok=$false;error='Unknown connector endpoint.'} $origin 404;return}
      }
    } catch { Json-Response $Client @{ok=$false;error=$_.Exception.Message} $origin 502;return }
}

$script:PairingCode=New-PairingCode
Write-Host ''
Write-Host '===============================================================' -ForegroundColor Cyan
Write-Host ' Tally Data Extraction Studio - Local Connector v1.2' -ForegroundColor Cyan
Write-Host '===============================================================' -ForegroundColor Cyan
Write-Host "Local connector: http://127.0.0.1:$BridgePort" -ForegroundColor Green
Write-Host 'Pairing code (paste into the website):' -ForegroundColor Yellow
Write-Host $script:PairingCode -ForegroundColor White
try { Set-Clipboard -Value $script:PairingCode; Write-Host '(Pairing code copied to clipboard.)' -ForegroundColor Green } catch {}
Write-Host ''
Write-Host 'Use the website to select a local Tally data folder or backup archive.'
Write-Host 'The connector only scans names/counts and creates a separate working copy.'
Write-Host 'For archives, TallyPrime must perform the native restore. For data folders, point TallyPrime to the working copy.'
Write-Host 'After the company is loaded, enable the Tally HTTP/XML server (normally port 9000) and connect.'
Write-Host 'The connector binds only to 127.0.0.1 and only sends Tally EXPORT requests.'
Write-Host 'Keep this window open while using the website. Press Ctrl+C to stop.'
Write-Host ''
$listener=[System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback,$BridgePort)
try {
  $listener.Start()
  while($true){
    $client=$listener.AcceptTcpClient()
    try {$client.ReceiveTimeout=30000;Handle-Request $client}
    catch {try{Json-Response $client @{ok=$false;error='The local connector could not process the request.'} '' 400}catch{}}
    finally {$client.Close()}
  }
} catch {Write-Host "Connector stopped: $($_.Exception.Message)" -ForegroundColor Red}
finally {if($listener){$listener.Stop()}}
