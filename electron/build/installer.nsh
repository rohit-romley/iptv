!macro customInit
  nsExec::ExecToLog 'taskkill /F /IM "IPTV Web Player.exe" /T'
  nsExec::ExecToLog 'taskkill /F /IM "iptv-web-player.exe" /T'
!macroend

!macro customUnInit
  nsExec::ExecToLog 'taskkill /F /IM "IPTV Web Player.exe" /T'
  nsExec::ExecToLog 'taskkill /F /IM "iptv-web-player.exe" /T'
!macroend
