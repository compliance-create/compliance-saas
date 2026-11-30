# 用 Excel COM 打开生成的 xlsx, 验证文件合法且格式落地
param(
  [Parameter(Mandatory=$true)][string]$Path,
  [Parameter(Mandatory=$true)][string]$JsonOut,
  [Parameter(Mandatory=$true)][string]$ResavedPath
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
  $ws = $wb.Worksheets.Item(1)

  $c3 = $ws.Range('C3')
  $chars = @()
  $len = $c3.Characters.Count
  for ($i = 1; $i -le $len; $i++) {
    $ch = $c3.Characters($i, 1)
    $chars += @{ color = [int]$ch.Font.Color; strike = [bool]$ch.Font.Strikethrough }
  }
  $distinct = @()
  foreach ($c in $chars) {
    $sig = "$($c.color)|$($c.strike)"
    if ($distinct -notcontains $sig) { $distinct += $sig }
  }

  $lastRow = $ws.UsedRange.Row + $ws.UsedRange.Rows.Count - 1

  $info = @{
    sheetCount = $wb.Worksheets.Count
    sheetName  = $ws.Name
    usedRows   = $lastRow
    a1Value    = [string]$ws.Range('A1').Value2
    a1Bold     = [bool]$ws.Range('A1').Font.Bold
    a1Size     = [double]$ws.Range('A1').Font.Size
    a1HAlign   = [int]$ws.Range('A1').HorizontalAlignment
    a1Fill     = [int]$ws.Range('A1').Interior.Color
    a1Merge    = [string]$ws.Range('A1').MergeArea.Address()
    a2Value    = [string]$ws.Range('A2').Value2
    a2Bold     = [bool]$ws.Range('A2').Font.Bold
    a2Fill     = [int]$ws.Range('A2').Interior.Color
    a2Borders  = [bool]$ws.Range('A2').Borders.Item(7).LineStyle
    row1Height = [double]$ws.Rows.Item(1).RowHeight
    colAWidth  = [double]$ws.Columns.Item(1).ColumnWidth
    freezeRows = [int]$ws.Application.ActiveWindow.FreezePanes
    c3Value    = [string]$c3.Value2
    c3RunSig   = $distinct
    a3Value    = [string]$ws.Range('A3').Value2
    a4Merge    = [string]$ws.Range('A4').MergeArea.Address()
    footText   = [string]$ws.Range("A$lastRow").Value2
    footMerge  = [string]$ws.Range("A$lastRow").MergeArea.Address()
    footSize   = [double]$ws.Range("A$lastRow").Font.Size
    footColor  = [int]$ws.Range("A$lastRow").Font.Color
  }

  $wb.SaveAs($ResavedPath, 51)
  $wb.Close($false)
  $wb = $null

  $json = $info | ConvertTo-Json -Depth 5
  [System.IO.File]::WriteAllText($JsonOut, $json, (New-Object System.Text.UTF8Encoding($false)))
  Write-Output "EXCEL_OK"
} finally {
  if ($wb) { try { $wb.Close($false) } catch {} }
  if ($xl) { try { $xl.Quit() } catch {} }
  [System.Runtime.InteropServices.Marshal]::ReleaseComObject($xl) 2>$null | Out-Null
}
