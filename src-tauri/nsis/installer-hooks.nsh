!macro NSIS_HOOK_POSTINSTALL
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="ELIANA POS LAN 4545"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="ELIANA POS LAN 4545" dir=in action=allow protocol=TCP localport=4545 profile=any'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="ELIANA POS LAN 4545"'
!macroend
