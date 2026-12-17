# Per-user registration of the release exe as a handler for the viewer's file
# types (HKCU only, no admin). Adds the app to Explorer's "Open with" list and
# to Settings > Default apps; it does not change which app is the default
# (Windows only lets the user do that). Re-run after moving the project folder
# or adding a file type, since every entry holds the exe's absolute path.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$exe = Join-Path $root "src-tauri\target\release\photo-viewer.exe"
$appName = "Rove PhotoViewer"
$command = "`"$exe`" `"%1`""

# ProgId names match the ones the Tauri installer writes.
$types = @(
  @{ ProgId = "JPEG Image"; Description = "JPEG Image File"; Exts = @(".jpg", ".jpeg") },
  @{ ProgId = "PNG Image"; Description = "PNG Image File"; Exts = @(".png") },
  @{ ProgId = "WebP Image"; Description = "WebP Image File"; Exts = @(".webp") },
  @{ ProgId = "AVIF Image"; Description = "AVIF Image File"; Exts = @(".avif") },
  @{ ProgId = "GIF Image"; Description = "GIF Image File"; Exts = @(".gif") },
  @{ ProgId = "HEIC Image"; Description = "High Efficiency Image File"; Exts = @(".heic", ".heif") },
  @{ ProgId = "MP4 Video"; Description = "MP4 Video File"; Exts = @(".mp4") }
)

# Create a key only if missing: New-Item -Force on an existing registry key
# wipes its values and subkeys.
function Confirm-Key($path) {
  if (-not (Test-Path -LiteralPath $path)) { New-Item -Path $path -Force | Out-Null }
}

function Set-Value($path, $name, $value) {
  Confirm-Key $path
  if ($name -eq "(default)") {
    Set-Item -LiteralPath $path -Value $value
  } else {
    New-ItemProperty -LiteralPath $path -Name $name -Value $value -PropertyType String -Force | Out-Null
  }
}

$classes = "HKCU:\Software\Classes"
$appKey = "$classes\Applications\photo-viewer.exe"
$capabilities = "HKCU:\Software\$appName\Capabilities"

Set-Value "$appKey\shell\open\command" "(default)" $command
Set-Value $appKey "FriendlyAppName" $appName
Set-Value $capabilities "ApplicationName" $appName
Set-Value $capabilities "ApplicationDescription" "Photo and video viewer"
Set-Value "HKCU:\Software\RegisteredApplications" $appName "Software\$appName\Capabilities"

foreach ($t in $types) {
  $progKey = "$classes\$($t.ProgId)"
  Set-Value $progKey "(default)" $t.Description
  Set-Value "$progKey\DefaultIcon" "(default)" "`"$exe`",0"
  Set-Value "$progKey\shell\open\command" "(default)" $command
  foreach ($ext in $t.Exts) {
    Set-Value "$classes\$ext\OpenWithProgids" $t.ProgId ""
    Set-Value "$appKey\SupportedTypes" $ext ""
    Set-Value "$capabilities\FileAssociations" $ext $t.ProgId
  }
}

# Tell Explorer the associations changed
Add-Type -Namespace Win32 -Name Shell -MemberDefinition @'
[DllImport("shell32.dll")] public static extern void SHChangeNotify(int eventId, uint flags, System.IntPtr item1, System.IntPtr item2);
'@
[Win32.Shell]::SHChangeNotify(0x08000000, 0, [System.IntPtr]::Zero, [System.IntPtr]::Zero)

Write-Host "Registered $appName for $(($types | ForEach-Object { $_.Exts }) -join ', ') -> $exe"
