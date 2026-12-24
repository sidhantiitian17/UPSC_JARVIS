; Only remove the JARVIS-owned current-user login item when it still points
; exactly at the uninstalled executable and the dedicated reminder argument.
; Preserve startup preferences through upgrades; no registry writes on install.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    Push $R0
    ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.upscjarvis.app.CoachReminder"
    ${if} $R0 == '$\"$INSTDIR\UPSC-JARVIS.exe$\" --jarvis-coach-login'
    ${orIf} $R0 == '$\"$INSTDIR\UPSC-JARVIS.exe$\" $\"--jarvis-coach-login$\"'
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.upscjarvis.app.CoachReminder"
      DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "com.upscjarvis.app.CoachReminder"
    ${endIf}
    Pop $R0
  ${endIf}
!macroend
