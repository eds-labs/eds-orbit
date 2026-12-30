!macro NSIS_HOOK_PREINSTALL
  ClearErrors
  ReadRegStr $0 HKLM "SOFTWARE\Microsoft\Windows NT\CurrentVersion" "CurrentBuildNumber"
  IfErrors unsupported_windows
  IntCmp $0 26200 supported_windows unsupported_windows supported_windows
  unsupported_windows:
    MessageBox MB_OK|MB_ICONSTOP "Orbit Packtisch requires Windows 11 version 25H2 (build 26200) or later." /SD IDOK
    SetErrorLevel 1
    Abort
  supported_windows:
!macroend
