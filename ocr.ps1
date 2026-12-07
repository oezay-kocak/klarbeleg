param([Parameter(Mandatory=$true)][string]$ImagePath)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
try {
    Add-Type -AssemblyName System.Runtime.WindowsRuntime
    $engineType = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
    $language = [Windows.Globalization.Language,Windows.Foundation,ContentType=WindowsRuntime]::new('de-DE')
    $engine = $engineType::TryCreateFromLanguage($language)
    if ($null -eq $engine) { throw 'OCR_SPRACHE_DE_FEHLT' }
    $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() |
        Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and $_.GetGenericArguments().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation' + [char]96 + '1' } |
        Select-Object -First 1
    function Await($Operation, [Type]$ResultType) {
        $task = $asTask.MakeGenericMethod($ResultType).Invoke($null, @($Operation))
        $task.GetAwaiter().GetResult()
    }
    $fileType = [Windows.Storage.StorageFile,Windows.Storage,ContentType=WindowsRuntime]
    $streamType = [Windows.Storage.Streams.IRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
    $decoderType = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $bitmapType = [Windows.Graphics.Imaging.SoftwareBitmap,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
    $resultType = [Windows.Media.Ocr.OcrResult,Windows.Foundation,ContentType=WindowsRuntime]
    $file = Await ($fileType::GetFileFromPathAsync($ImagePath)) $fileType
    $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode,Windows.Storage,ContentType=WindowsRuntime]::Read)) $streamType
    $decoder = Await ($decoderType::CreateAsync($stream)) $decoderType
    if ($decoder.PixelWidth -gt $engineType::MaxImageDimension -or $decoder.PixelHeight -gt $engineType::MaxImageDimension) { throw 'OCR_BILD_ZU_GROSS' }
    $bitmap = Await ($decoder.GetSoftwareBitmapAsync()) $bitmapType
    $result = Await ($engine.RecognizeAsync($bitmap)) $resultType
    $result.Lines | ForEach-Object { $_.Text }
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
