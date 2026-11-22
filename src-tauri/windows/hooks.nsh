; Custom NSIS hooks for the Tauri installer.

; Give Explorer's "Open with" / "Choose an app" dialog an explicit display name
; instead of relying on the cached exe FileDescription (Windows caches that in
; MuiCache and can keep showing a stale name from an older build).
!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName" "${PRODUCTNAME}"
  DeleteRegValue HKCU "Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache" "$INSTDIR\${MAINBINARYNAME}.exe.FriendlyAppName"
  DeleteRegValue HKCU "Software\Classes\Local Settings\Software\Microsoft\Windows\Shell\MuiCache" "$INSTDIR\${MAINBINARYNAME}.exe.ApplicationCompany"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegValue SHCTX "Software\Classes\Applications\${MAINBINARYNAME}.exe" "FriendlyAppName"
!macroend
