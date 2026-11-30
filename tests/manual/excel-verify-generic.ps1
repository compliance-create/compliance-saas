param(
  [Parameter(Mandatory=$true)][string]$Path,
  [Parameter(Mandatory=$true)][string]$JsonOut,
  [Parameter(Mandatory=$true)][string]$ResavedPath,
  [Parameter(Mandatory=$true)][string]$DumpOut
)
$ErrorActionPreference = 'Stop'

$xl = $null
$wb = $null
try {
  $xl = New-Object -ComObject Excel.Application
  $xl.Visible = $false
  $xl.DisplayAlerts = $false
  $xl.AskToUpdateLinks = $false

  $wb = $xl.Workbooks.Open($Path, 0, $true)

  $sheets = @()
  $dump = New-Object System.Text.StringBuilder
  for ($s = 1; $s -le $wb.Worksheets.Count; $s++) {
    $ws = $wb.Worksheets.Item($s)
    $ur = $ws.UsedRange
    $sheets += @{
      index = $s
      name = $ws.Name
      rows = $ur.Rows.Count
      cols = $ur.Columns.Count
      address = [string]$ur.Address()
    }
    [void]$dump.AppendLine("=== SHEET $s : $($ws.Name) : $($ur.Address()) ===")
    $maxR = [Math]::Min($ur.Rows.Count, 40)
    $maxC = [Math]::Min($ur.Columns.Count, 12)
    for ($r = 1; $r -le $maxR; $r++) {
      $line = @()
      for ($c = 1; $c -le $maxC; $c++) {
        $v = $ws.Cells.Item($ur.Row + $r - 1, $ur.Column + $c - 1).Value2
        if ($null -eq $v) { $v = '' }
        $line += ([string]$v) -replace "`t", ' ' -replace "`r?`n", ' '
      }
      [void]$dump.AppendLine(("R{0}`t{1}" -f $r, ($line -join "`t")))
    }
  }

  $wb.SaveAs($ResavedPath, 51)
  $wb.Close($false)
  $wb = $null

  [System.IO.File]::WriteAllText($DumpOut, $dump.ToString(), (New-Object System.Text.UTF8Encoding($false)))
  $info = @{ sheets = $sheets }
  [System.IO.File]::WriteAllText($JsonOut, ($info | ConvertTo-Json -Depth 5), (New-Object System.Text.UTF8Encoding($false)))
  Write-Output "EXCEL_OK"
} finally {
  if ($wb) { try { $wb.Close($false) } catch {} }
  if ($xl) { try { $xl.Quit() } catch {} }
  if ($xl) { [System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl) 2>$null | Out-Null }
}
