; Offers the official ArtCraft Launcher after a first install.
; Nothing from ArtCraft is bundled or changed, so it updates from its own makers.
; isUpdated covers only auto-update, so also note an existing install before setup writes anything.
!ifndef BUILD_UNINSTALLER
  Var hadInstall

  !macro customInit
    ReadRegStr $R0 HKCU "${INSTALL_REGISTRY_KEY}" InstallLocation
    ReadRegStr $R1 HKLM "${INSTALL_REGISTRY_KEY}" InstallLocation
    StrCpy $hadInstall "$R0$R1"
  !macroend
!endif

!macro customInstall
  ${ifNot} ${isUpdated}
  ${andIf} $hadInstall == ""
    MessageBox MB_YESNO|MB_ICONQUESTION "Would you also like ArtCraft Launcher (free video, photo and design apps by the ArtCraft team)?$\r$\n$\r$\nThis opens its official download page. Internet is needed." /SD IDNO IDNO skipArtCraft
    ExecShell "open" "https://github.com/storytold/craft-launcher/releases/latest"
    skipArtCraft:
  ${endIf}
!macroend
