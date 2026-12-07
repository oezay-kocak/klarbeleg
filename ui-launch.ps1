function Read-KlarbelegHttp {
    param([string]$Address)
    $request = [Net.HttpWebRequest]::Create($Address)
    $request.Proxy = $null
    $request.AllowAutoRedirect = $false
    $request.Timeout = 1200
    $request.ReadWriteTimeout = 1200
    try {
        $response = $request.GetResponse()
    } catch [Net.WebException] {
        if ($_.Exception.Response) { $_.Exception.Response.Dispose() }
        return $null
    }
    try {
        if ([int]$response.StatusCode -ne 200) { return $null }
        $reader = [IO.StreamReader]::new($response.GetResponseStream(), [Text.Encoding]::UTF8)
        try {
            $chars = New-Object char[] 32768
            $count = $reader.ReadBlock($chars, 0, $chars.Length)
            return [string]::new($chars, 0, $count)
        } catch [IO.IOException] {
            return $null
        } finally { $reader.Dispose() }
    } finally { $response.Dispose() }
}

function Test-KlarbelegPort {
    param([int]$Port)
    $client = [Net.Sockets.TcpClient]::new()
    try {
        $pending = $client.ConnectAsync('127.0.0.1', $Port)
        return $pending.Wait(400) -and $client.Connected
    } catch { return $false }
    finally { $client.Dispose() }
}

function Get-KlarbelegEndpoint {
    param([string]$Address, [string]$Project)
    $marker = Read-KlarbelegHttp "$Address/api/ready"
    if ($null -eq $marker) { return 'unidentified' }
    try { $data = ConvertFrom-Json -InputObject $marker -ErrorAction Stop }
    catch { return 'unidentified' }
    if ($data.service -ne 'klarbeleg' -or $data.project -ne $Project) { return 'unidentified' }
    $html = Read-KlarbelegHttp "$Address/"
    $js = Read-KlarbelegHttp "$Address/app.js"
    if ($html -like '*id="demo"*' -and $js -like '*/api/demo*' -and $js -like '*/api/analyze*') {
        return 'ready'
    }
    return 'incomplete'
}

function Show-KlarbelegBrowser {
    param([string]$Address, [switch]$NoBrowser, [scriptblock]$BrowserOpener)
    Write-Host "Klarbeleg ist bereit. Adresse im Windows-Browser: $Address"
    if ($NoBrowser) { return }
    try {
        if ($BrowserOpener) { & $BrowserOpener $Address }
        else { Start-Process -FilePath $Address -ErrorAction Stop }
    } catch {
        Write-Warning "Der Windows-Standardbrowser konnte nicht geöffnet werden. Bitte manuell öffnen: $Address"
    }
}

function Start-KlarbelegUi {
    param(
        [string]$Root,
        [scriptblock]$Prepare,
        [switch]$NoBrowser,
        [scriptblock]$BrowserOpener
    )
    $port = 8765
    if ($env:KLARBELEG_UI_PORT -and
        (![int]::TryParse($env:KLARBELEG_UI_PORT, [ref]$port) -or $port -lt 1 -or $port -gt 65535)) {
        throw 'Klarbeleg-Start: KLARBELEG_UI_PORT muss ein fester Port zwischen 1 und 65535 sein.'
    }
    $address = "http://127.0.0.1:$port"
    Write-Host "Klarbeleg-Adresse: $address"
    $hash = [Security.Cryptography.SHA256]::Create()
    try {
        $project = [BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes(
            [IO.Path]::GetFullPath($Root).TrimEnd('\').ToLowerInvariant()
        ))).Replace('-', '').ToLowerInvariant()
    } finally { $hash.Dispose() }

    if (Test-KlarbelegPort $port) {
        switch (Get-KlarbelegEndpoint $address $project) {
            'ready' {
                Write-Host 'Der Prüfplatz aus diesem Projekt läuft bereits.'
                Show-KlarbelegBrowser $address -NoBrowser:$NoBrowser -BrowserOpener $BrowserOpener
                return
            }
            'incomplete' {
                throw "Klarbeleg läuft auf $address, liefert aber die Oberfläche noch nicht vollständig aus."
            }
            default {
                throw "Port $port ist bereits belegt. Der Listener konnte diesem Klarbeleg-Projekt nicht zugeordnet werden. Adresse: $address"
            }
        }
    }

    $node = & $Prepare
    $start = [Diagnostics.ProcessStartInfo]::new($node, 'ui-server.ts')
    $start.WorkingDirectory = $Root
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $child = [Diagnostics.Process]::Start($start)
    try {
        $timer = [Diagnostics.Stopwatch]::StartNew()
        $ready = $false
        while (!$child.HasExited -and $timer.Elapsed.TotalSeconds -lt 20) {
            if ((Test-KlarbelegPort $port) -and (Get-KlarbelegEndpoint $address $project) -eq 'ready' -and !$child.HasExited) {
                $ready = $true
                break
            }
            Start-Sleep -Milliseconds 150
        }
        if (!$ready) {
            if ($child.HasExited) {
                throw "Klarbeleg-Server wurde beim Start beendet (Exitcode $($child.ExitCode)). Adresse: $address"
            }
            throw "Klarbeleg war nach 20 Sekunden per HTTP noch nicht bereit. Adresse: $address"
        }
        Show-KlarbelegBrowser $address -NoBrowser:$NoBrowser -BrowserOpener $BrowserOpener
        while (!$child.WaitForExit(250)) { }
        if ($child.ExitCode -ne 0) { throw "Klarbeleg-Server wurde beendet (Exitcode $($child.ExitCode)). Adresse: $address" }
    } finally {
        try {
            if (!$child.HasExited) { $child.Kill(); [void]$child.WaitForExit(5000) }
        } catch [InvalidOperationException] {
            if (!$child.HasExited) { throw }
        } finally { $child.Dispose() }
    }
}
