!macro NSIS_HOOK_PREUNINSTALL
  ; Backend, bridge, and helper processes started from the install directory
  ; lock files there. Stop them first so the install directory can be removed.
  IfFileExists "$INSTDIR\backend\scripts\Stop-TunnelDashboardProcesses.ps1" 0 td_uninstall_stop_done
    nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\backend\scripts\Stop-TunnelDashboardProcesses.ps1" -InstallDir "$INSTDIR"'
    Pop $0
  td_uninstall_stop_done:
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; The generated uninstaller only deletes files from its build manifest and
  ; removes directories only when they are empty. Runtime files in backend and
  ; older folders such as backups keep the install directory behind.
  ; Remove the install directory contents only. User data, including the TD
  ; Central Memory under %APPDATA%\TunnelDashboard\memory, is never touched.
  StrCmp $INSTDIR "" td_uninstall_cleanup_done
  RMDir /r /REBOOTOK "$INSTDIR\backend"
  RMDir /r /REBOOTOK "$INSTDIR\backups"
  RMDir /REBOOTOK "$INSTDIR"
  td_uninstall_cleanup_done:
!macroend
