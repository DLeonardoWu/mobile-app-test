# Match a single keyboard candidate. The screen and recognized text stay in memory.
param([int]$Code,[int]$Width,[int]$Height,[int]$Left,[int]$Top,[int]$Right,[int]$Bottom)
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  Add-Type -AssemblyName System.Drawing
  $null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
  $null = [Windows.Storage.Streams.InMemoryRandomAccessStream,Windows.Storage.Streams,ContentType=WindowsRuntime]
  $null = [Windows.Graphics.Imaging.BitmapDecoder,Windows.Graphics.Imaging,ContentType=WindowsRuntime]
  $taskMethod = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethodDefinition -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  function Wait-WinRtOperation($Operation, [Type]$ResultType) {
    $task = $taskMethod.MakeGenericMethod($ResultType).Invoke($null,@($Operation))
    if (-not $task.Wait(4500)) { throw 'timeout' }
    $task.Result
  }
  $language = [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages | Where-Object { $_.LanguageTag -eq 'zh-Hans-CN' } | Select-Object -First 1
  if (-not $language) { exit 2 }
  $reader = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
  $buffer = [IO.MemoryStream]::new()
  [Console]::OpenStandardInput().CopyTo($buffer)
  $buffer.Position = 0
  $source = [Drawing.Bitmap]::new($buffer)
  if ($source.Width -ne $Width -or $source.Height -ne $Height) { exit 2 }
  if ($Left -lt 0 -or $Top -lt 0 -or $Right -gt $Width -or $Bottom -gt $Height -or $Left -ge $Right -or $Top -ge $Bottom) { exit 2 }
  $area = $source.Clone([Drawing.Rectangle]::new($Left,$Top,($Right-$Left),($Bottom-$Top)),[Drawing.Imaging.PixelFormat]::Format32bppArgb)
  # Empty protected frames are not proof of rejection. Do not retain the underlying message.
  $blank = $true
  for ($x=6; $x -lt $area.Width -and $blank; $x+=24) {
    for ($y=6; $y -lt $area.Height; $y+=24) {
      if ($area.GetPixel($x,$y).GetBrightness() -gt 0.05) { $blank = $false; break }
    }
  }
  if ($blank) { 'BLANK'; exit 0 }
  $encoded = [IO.MemoryStream]::new()
  $area.Save($encoded,[Drawing.Imaging.ImageFormat]::Png)
  $stream = [Windows.Storage.Streams.InMemoryRandomAccessStream]::new()
  $writer = [Windows.Storage.Streams.DataWriter]::new($stream)
  $writer.WriteBytes($encoded.ToArray())
  $null = Wait-WinRtOperation $writer.StoreAsync() ([uint32])
  $stream.Seek(0)
  $decoder = Wait-WinRtOperation ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $pixels = Wait-WinRtOperation $decoder.GetSoftwareBitmapAsync() ([Windows.Graphics.Imaging.SoftwareBitmap])
  $words = Wait-WinRtOperation $reader.RecognizeAsync($pixels) ([Windows.Media.Ocr.OcrResult])
  foreach ($line in $words.Lines) {
    foreach ($word in $line.Words) {
      if ($word.Text -ceq [string][char]$Code) {
        $rect = $word.BoundingRect
        $x = [int]($Left + $rect.X + $rect.Width/2)
        $y = [int]($Top + $rect.Y + $rect.Height/2)
        if ($rect.Width -gt 24 -and $rect.Height -gt 24 -and $rect.Width -lt 96) { "$x,$y" }
      }
    }
  }
} catch { exit 2 }
