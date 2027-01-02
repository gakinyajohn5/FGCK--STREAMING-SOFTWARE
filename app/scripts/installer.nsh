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

; Removes the shortcuts the app renamed to the church's name.
!macro removeChurchShortcuts folder
  ClearErrors
  FileOpen $R2 "$APPDATA\${folder}\shortcuts.txt" r
  ${ifNot} ${Errors}
    ${Do}
      ClearErrors
      FileReadUTF16LE $R2 $R3
      ${if} ${Errors}
        ${ExitDo}
      ${endIf}
      StrCpy $R4 $R3 1 -1
      ${if} $R4 == "$\n"
        StrCpy $R3 $R3 -2
      ${endIf}
      StrCpy $R4 $R3 4 -4
      ${if} $R4 == ".lnk"
        Delete "$R3"
      ${endIf}
    ${Loop}
    FileClose $R2
  ${endIf}
!macroend

; On a real uninstall (not an update), ask whether to keep the user's data.
!macro customUnInstall
  ${ifNot} ${isUpdated}
    SetShellVarContext current
    !insertmacro removeChurchShortcuts "fgck-kiserian-studio"
    !insertmacro removeChurchShortcuts "FGCK Kiserian Studio"
    MessageBox MB_YESNO|MB_ICONQUESTION "Keep your songs, settings, saved designs and activation for next time?$\r$\n$\r$\nChoose No to remove them. Recordings are not touched." /SD IDYES IDYES keepData
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 "Permanently delete that data? This cannot be undone." /SD IDNO IDNO keepData
    SetShellVarContext current
    RMDir /r "$APPDATA\fgck-kiserian-studio"
    RMDir /r "$APPDATA\FGCK Kiserian Studio"
    keepData:
  ${endIf}
!macroend
