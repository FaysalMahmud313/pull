!macro customInstall
  DetailPrint "Saving disk space"
  nsExec::Exec '"$SYSDIR\compact.exe" /c /q /s:"$INSTDIR" /exe:lzx *.exe *.dll *.dat *.asar *.pak *.html *.txt'
  Pop $0
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    DeleteRegKey HKCU "Software\Google\Chrome\NativeMessagingHosts\app.pull.desktop"
  ${endIf}
!macroend
