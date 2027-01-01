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
!macro NSIS_HOOK_POSTINSTALL
  ; Privileged helper binaries must never be writable by standard users.
  ; Remove inherited ACLs and grant only SYSTEM/Admins full control and Users RX.
  IfFileExists "$INSTDIR\backend\privileged-helper\PrivilegedHelper.exe" 0 td_helper_acl_missing
    nsExec::ExecToLog '"$SYSDIR\icacls.exe" "$INSTDIR\backend\privileged-helper" /inheritance:r /grant:r "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" "*S-1-5-32-545:(OI)(CI)RX" /T /C'
    Pop $0
    StrCmp $0 "0" td_helper_acl_done
    MessageBox MB_ICONSTOP "Could not secure the privileged helper ACL (icacls exit code: $0). Installation will be aborted."
    Abort
  td_helper_acl_missing:
    MessageBox MB_ICONSTOP "The privileged helper is missing from the installation. Installation will be aborted."
    Abort
  td_helper_acl_done:
!macroend
