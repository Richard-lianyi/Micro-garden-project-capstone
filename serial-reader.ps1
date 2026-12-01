param([string]$PortName = 'COM5')
$ErrorActionPreference = 'Stop'
$inputStream = [Console]::OpenStandardInput()
$commandByte = New-Object byte[] 1
$commands = @{
  88 = 'WATER_NOW_2'
  83 = 'RESET_WATER_LOCK_2'
  97 = 'RULE10'
  98 = 'RULE11'
  99 = 'RULE20'
  100 = 'RULE21'
  112 = 'PLANT0'
  113 = 'PLANT1'
  114 = 'PLANT2'
  115 = 'PLANT3'
  116 = 'PLANT4'
  117 = 'PLANT5'
  118 = 'PLANT6'
  87 = 'WATER_NOW'  # W
  82 = 'RESET_WATER_LOCK' # R
  65 = 'LIGHT_AUTO' # A
  76 = 'LIGHT_ON'   # L
  79 = 'LIGHT_OFF'  # O
}
# ASCII digits 0-7 encode sensor and destination pump.
for ($i = 0; $i -lt 8; $i++) {
  $commands[48 + $i] = 'MOVE{0}{1}' -f (1 + [Math]::Floor($i / 2)), (1 + $i % 2)
}
$commandRead = $inputStream.ReadAsync($commandByte, 0, 1)
while ($true) {
  $serial = $null
  try {
    $serial = New-Object System.IO.Ports.SerialPort $PortName,9600,None,8,one
    $serial.ReadTimeout = 1000
    $serial.WriteTimeout = 1000
    # Avoid deliberately resetting the Uno and clearing pump lockouts on reconnect.
    $serial.DtrEnable = $false
    $serial.Open()
    # Drop a request queued for a previous connection.
    if ($commandRead -and $commandRead.IsCompleted) {
      if ($commandRead.GetAwaiter().GetResult() -eq 0) { $commandRead = $null }
      else { $commandRead = $inputStream.ReadAsync($commandByte, 0, 1) }
    }
    [Console]::WriteLine('STATUS,CONNECTED')
    $telemetryAge = [Diagnostics.Stopwatch]::StartNew()
    while ($true) {
      if ($commandRead -and $commandRead.IsCompleted) {
        if ($commandRead.GetAwaiter().GetResult() -eq 0) {
          $commandRead = $null
        } else {
          $command = $commands[[int]$commandByte[0]]
          if ($commandByte[0] -in 67,84) {
            $frame = ''
            while (($next = $inputStream.ReadByte()) -ge 0 -and $next -ne 10) { $frame += [char]$next }
            if ($commandByte[0] -eq 84 -and $frame -match '^\d{1,4}$') { $command = 'TIME,' + $frame }
            elseif ($commandByte[0] -eq 67 -and $frame -match '^\d{1,4},\d{1,4},\d{1,2}$') { $command = 'CAL,' + $frame }
          }
          $commandRead = $inputStream.ReadAsync($commandByte, 0, 1)
          if ($command) { $serial.WriteLine($command) }
        }
      }
      try {
        $line = $serial.ReadLine().Trim()
        if ($line.StartsWith('DATA,SOIL_RAW=')) { $telemetryAge.Restart() }
        [Console]::WriteLine($line)
      }
      catch [System.TimeoutException] { }
      if ($telemetryAge.Elapsed.TotalSeconds -ge 12) {
        throw 'No telemetry for 12 seconds. Reconnecting USB serial.'
      }
    }
  } catch { [Console]::WriteLine('STATUS,ERROR,' + $_.Exception.Message) }
  finally { if ($serial) { $serial.Dispose() } }
  Start-Sleep -Seconds 3
}
